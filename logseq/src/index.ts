import '@logseq/libs';
import { ApiError, createClient } from '../../core/client.ts';
import { ID_PROPERTY, TEXT_ID_PROPERTY } from '../../core/markdown.ts';
import { record } from '../../core/parse.ts';
import { dailyLine, summary } from '../../core/summary.ts';
import { runSync } from '../../core/sync.ts';
import { GraphWriter, currentGraph, findPages } from './graph-writer.ts';
import { fetchHttp } from './http.ts';
import { appendToJournal } from './journal.ts';
import { SCHEMA, graphState, readSettings, saveGraphState } from './settings.ts';

/** How long after "Reset" the confirming second run counts. */
const CONFIRM_MS = 30_000;

let syncing = false;
let pairing = false;
let timer: number | null = null;
let resetAsked = 0;

function message(text: string, status: 'success' | 'warning' | 'error' = 'success'): void {
	void logseq.UI.showMsg(`ReadMeliora: ${text}`, status);
}

const reason = (cause: unknown) => (cause instanceof Error ? cause.message : '');

interface SyncRequest {
	quiet: boolean;
	/** Fetch everything again and rewrite it. */
	resync?: boolean;
	/** Rewrite only this note. */
	only?: string;
}

async function sync({ quiet, resync = false, only }: SyncRequest): Promise<void> {
	const graph = await currentGraph();
	const state = graph ? graphState(graph) : null;
	if (!graph || !state?.deviceKey) {
		if (!quiet) message('connect this graph in the plugin settings first.', 'warning');
		return;
	}
	if (syncing) {
		if (!quiet) message('already syncing.', 'warning');
		return;
	}
	syncing = true;
	try {
		if (!quiet) message('syncing…');
		const settings = readSettings();
		if (resync && !only) saveGraphState(graph, { cursor: '' });
		const client = createClient(fetchHttp, settings.server, state.deviceKey);
		const writer = await GraphWriter.open(settings, graph);
		const result = await runSync({
			client,
			writer,
			filter: settings.filter,
			cursor: state.cursor,
			pendingText: state.pendingText,
			fullText: settings.fullText,
			refetchText: resync,
			only,
			save: async (progress) => saveGraphState(graph, progress)
		});
		if (writer.renderer.error) message(writer.renderer.error, 'warning');
		if (only) {
			message(result.found ? 'page resynced.' : 'this page has no highlights in ReadMeliora now.');
			return;
		}
		saveGraphState(graph, { lastSyncAt: new Date().toISOString() });
		const line = dailyLine(result);
		if (settings.dailyNote && line) {
			// The pages themselves synced, so a journal problem is only logged.
			await appendToJournal(line).catch((cause) => console.error('ReadMeliora: could not write the journal', cause));
		}
		if (!quiet || result.created) message(summary(result));
	} catch (cause) {
		if (cause instanceof ApiError && cause.status === 401) {
			// Revoked under Settings › Devices. The pages stay; pairing again picks them back up.
			saveGraphState(graph, { deviceKey: '', deviceName: '', cursor: '', pendingText: [] });
			message('this graph was disconnected. Pair it again in the plugin settings to keep syncing.', 'warning');
		} else if (!quiet) {
			message(`sync failed. ${reason(cause)}`.trim(), 'error');
		}
		console.error('ReadMeliora sync failed', cause);
	} finally {
		syncing = false;
	}
}

async function pair(code: string): Promise<void> {
	const graph = await logseq.App.getCurrentGraph();
	if (!graph || pairing) return;
	pairing = true;
	try {
		const name = `Logseq: ${graph.name.split('/').pop()}`.slice(0, 60);
		const { deviceKey, device } = await createClient(fetchHttp, readSettings().server).pair(code, name, 'logseq');
		// A fresh cursor: the first sync sends every note, and adopts the pages already here by id.
		saveGraphState(graph.url, { deviceKey, deviceName: device.name, cursor: '', lastSyncAt: '', pendingText: [] });
		logseq.updateSettings({ pairingCode: '' });
		message('paired. Syncing your highlights…');
		void sync({ quiet: false });
	} catch (cause) {
		message(`pairing failed. ${reason(cause)}`.trim(), 'error');
	} finally {
		pairing = false;
	}
}

async function unpair(): Promise<void> {
	const graph = await currentGraph();
	const state = graph ? graphState(graph) : null;
	if (!graph || !state?.deviceKey) {
		message('this graph is not paired.', 'warning');
		return;
	}
	try {
		await createClient(fetchHttp, readSettings().server, state.deviceKey).unpair();
	} catch (cause) {
		// Already revoked in ReadMeliora: forget the key anyway.
		if (!(cause instanceof ApiError && cause.status === 401)) {
			message(`could not unpair. ${reason(cause)}`.trim(), 'error');
			return;
		}
	}
	saveGraphState(graph, { deviceKey: '', deviceName: '', cursor: '', pendingText: [] });
	message('unpaired. Your pages stay in the graph.');
}

async function resyncPage(): Promise<void> {
	const current = await logseq.Editor.getCurrentPage();
	// Zoomed into a block, the "current page" is that block.
	const pageId = record(record(current).page).id;
	const page = record(typeof pageId === 'number' ? await logseq.Editor.getPage(pageId) : current);
	const found = page.originalName ?? page['original-name'] ?? page.name;
	const name = typeof found === 'string' ? found.toLowerCase() : null;
	let key: string | null = null;
	for (const property of [ID_PROPERTY, TEXT_ID_PROPERTY]) {
		for (const [value, ref] of await findPages(property)) {
			if (name && ref.name.toLowerCase() === name) key ??= value;
		}
	}
	if (!key) message('open a ReadMeliora page first.', 'warning');
	else await sync({ quiet: false, resync: true, only: key });
}

/** Deletes every page the plugin made, on the second run. */
async function reset(): Promise<void> {
	const graph = await currentGraph();
	if (!graph || syncing) {
		message('wait for the sync to finish.', 'warning');
		return;
	}
	const pages = [...(await findPages(ID_PROPERTY)).values(), ...(await findPages(TEXT_ID_PROPERTY)).values()];
	if (Date.now() - resetAsked > CONFIRM_MS) {
		resetAsked = Date.now();
		message(
			`this deletes ${pages.length} synced pages, with anything you wrote on them. Run "ReadMeliora: Reset" again within 30 seconds to confirm.`,
			'warning'
		);
		return;
	}
	resetAsked = 0;
	syncing = true;
	try {
		for (const page of pages) await logseq.Editor.deletePage(page.name);
		saveGraphState(graph, { cursor: '', lastSyncAt: '', pendingText: [] });
		message(`deleted ${pages.length} pages. The next sync makes them again; unpair to stop that.`);
	} catch (cause) {
		message(`reset did not finish. ${reason(cause)}`.trim(), 'error');
	} finally {
		syncing = false;
	}
}

async function showLabels(): Promise<void> {
	const graph = await currentGraph();
	const key = graph ? graphState(graph).deviceKey : '';
	if (!key) {
		message('connect this graph in the plugin settings first.', 'warning');
		return;
	}
	try {
		const labels = await createClient(fetchHttp, readSettings().server, key).labels();
		message(labels.length ? `your labels: ${labels.map((label) => label.name).join(', ')}` : 'you have no labels yet.');
	} catch (cause) {
		message(`could not load your labels. ${reason(cause)}`.trim(), 'error');
	}
}

async function showStatus(): Promise<void> {
	const graph = await currentGraph();
	const state = graph ? graphState(graph) : null;
	if (!state?.deviceKey) message('this graph is not paired.');
	else {
		const last = state.lastSyncAt ? `Last synced ${new Date(state.lastSyncAt).toLocaleString()}.` : 'Not synced yet.';
		message(`connected as "${state.deviceName}". ${last}`);
	}
}

function scheduleSync(): void {
	if (timer !== null) window.clearInterval(timer);
	const { syncMinutes } = readSettings();
	timer = syncMinutes > 0 ? window.setInterval(() => void sync({ quiet: true }), syncMinutes * 60_000) : null;
}

async function main(): Promise<void> {
	const commands: [string, string, () => Promise<void>][] = [
		['sync-now', 'Sync now', () => sync({ quiet: false })],
		['resync-page', 'Resync this page', resyncPage],
		['resync-all', 'Resync all', () => sync({ quiet: false, resync: true })],
		['show-labels', 'Show my labels', showLabels],
		['status', 'Show connection', showStatus],
		['unpair', 'Unpair this graph', unpair],
		['reset', 'Reset (delete synced pages)', reset]
	];
	for (const [key, label, run] of commands) {
		logseq.App.registerCommandPalette({ key: `readmeliora-${key}`, label: `ReadMeliora: ${label}` }, () => void run());
	}
	logseq.provideModel({ readmelioraSync: () => void sync({ quiet: false }) });
	logseq.App.registerUIItem('toolbar', {
		key: 'readmeliora-sync',
		template: '<a class="button" data-on-click="readmelioraSync" title="Sync ReadMeliora highlights"><i class="ti ti-highlight"></i></a>'
	});

	logseq.onSettingsChanged((next: Record<string, unknown>, previous: Record<string, unknown>) => {
		const code = typeof next.pairingCode === 'string' ? next.pairingCode.replace(/[\s-]/g, '') : '';
		// A Pairing Code is 8 characters; settings arrive as they are typed.
		if (next.pairingCode !== previous.pairingCode && code.length === 8) void pair(code);
		if (next.syncMinutes !== previous.syncMinutes) scheduleSync();
	});
	logseq.App.onCurrentGraphChanged(() => void sync({ quiet: true }));
	logseq.beforeunload(async () => {
		if (timer !== null) window.clearInterval(timer);
	});

	scheduleSync();
	void sync({ quiet: true });
}

logseq.useSettingsSchema(SCHEMA);
void logseq.ready(main).catch(console.error);
