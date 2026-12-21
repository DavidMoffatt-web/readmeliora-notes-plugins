import '@logseq/libs';
import { ApiError, createClient } from '../../core/client.ts';
import { deletePages, pageList, pageQuery, resetConfirmed, type ResetAsked, type ResetPage } from '../../core/logseq.ts';
import { ID_PROPERTY, TEXT_ID_PROPERTY } from '../../core/markdown.ts';
import { record } from '../../core/parse.ts';
import { waitFor } from '../../core/ready.ts';
import { DEFAULT_SERVER, pairingPage } from '../../core/settings.ts';
import { NOTHING_ON, dailyLine, failureLine, summary } from '../../core/summary.ts';
import { StopSync, pairingGuard, runSync } from '../../core/sync.ts';
import { GraphWriter, currentGraph, findPages, pageBlocks } from './graph-writer.ts';
import { fetchHttp } from './http.ts';
import { appendToJournal } from './journal.ts';
import { graphSettings, graphState, readSettings, saveGraphState, schema } from './settings.ts';

/** How long after "Reset" the confirming second run counts. */
const CONFIRM_MS = 30_000;

let syncing = false;
let pairing = false;
let timer: number | null = null;
let resetAsked: ResetAsked | null = null;
/** The graph changed, or one was paired, during a sync, so it is synced next. */
let followUp = false;
/** Resolves once the open graph can be searched for its pages. */
let settled: Promise<void> = Promise.resolve();

/** Logseq says when it has indexed a graph, but not whether it already has, so the wait is short. */
const whenIndexed = () => waitFor(() => false, (ready) => logseq.App.onGraphAfterIndexed(() => ready()), 5000);

function finishSyncing(): void {
	syncing = false;
	if (!followUp) return;
	followUp = false;
	void sync({ quiet: true });
}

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
	if (syncing) {
		if (!quiet) message('already syncing.', 'warning');
		return;
	}
	syncing = true;
	let graph: string | null = null;
	/** The pairing this run works for. */
	let key = '';
	const repaired = () => graph !== null && graphState(graph).deviceKey !== key;
	try {
		await settled;
		graph = await currentGraph();
		const state = graph ? graphState(graph) : null;
		if (!graph || !state?.deviceKey) {
			if (!quiet) message('connect this graph in the plugin settings first.', 'warning');
			return;
		}
		const here = graph;
		key = state.deviceKey;
		const stillPaired = pairingGuard(key, () => graphState(here).deviceKey);
		if (!quiet) message('syncing…');
		const settings = graphSettings(here);
		if (resync && !only) saveGraphState(here, { cursor: '', failed: [] });
		const client = createClient(fetchHttp, settings.server, key);
		const writer = await GraphWriter.open(settings, here, stillPaired);
		const result = await runSync({
			client,
			writer,
			filter: settings.filter,
			cursor: state.cursor,
			pendingText: state.pendingText,
			texts: state.texts,
			scope: state.scope,
			failed: state.failed,
			highlights: settings.highlights,
			fullText: settings.fullText,
			allItems: settings.allItems,
			refetchText: resync,
			only,
			manual: !quiet,
			save: async (progress) => {
				stillPaired();
				saveGraphState(here, progress);
			}
		});
		if (result.off) {
			if (!quiet) message(NOTHING_ON, 'warning');
			return;
		}
		if (writer.renderer.error) message(writer.renderer.error, 'warning');
		const failures = failureLine(result);
		if (failures && (!quiet || result.newFailures)) message(failures, 'warning');
		if (only) {
			if (!failures) message(result.found ? 'page resynced.' : 'there is nothing to resync this page with.');
			return;
		}
		stillPaired();
		saveGraphState(here, { lastSyncAt: new Date().toISOString() });
		const line = dailyLine(result);
		if (settings.dailyNote && line && (await currentGraph()) === here) {
			// The pages themselves synced, so a journal problem is only logged.
			await appendToJournal(line).catch((cause) => console.error('ReadMeliora: could not write the journal', cause));
		}
		if (!quiet || result.created) message(summary(result));
	} catch (cause) {
		if (repaired()) {
			// Unpaired or paired again meanwhile: nothing this run met is about the pairing there is now.
		} else if (graph && cause instanceof ApiError && cause.status === 401) {
			// Revoked under Settings › Devices. The pages stay; pairing again picks them back up.
			saveGraphState(graph, forgotten());
			message('this graph was disconnected. Pair it again in the plugin settings to keep syncing.', 'warning');
		} else if (!quiet) {
			message(`sync ${cause instanceof StopSync ? 'stopped' : 'failed'}. ${reason(cause)}`.trim(), 'error');
		}
		console.error('ReadMeliora sync failed', cause);
	} finally {
		finishSyncing();
	}
}

const forgotten = () => ({ deviceKey: '', deviceName: '', server: '', cursor: '', pendingText: [], texts: [], failed: [], scope: '' });

async function pair(code: string): Promise<void> {
	const graph = await logseq.App.getCurrentGraph();
	if (!graph || pairing) return;
	pairing = true;
	try {
		const name = `Logseq: ${graph.name.split('/').pop()}`.slice(0, 60);
		const { server } = readSettings();
		const { deviceKey, device } = await createClient(fetchHttp, server).pair(code, name, 'logseq');
		// A fresh cursor: the first sync sends every note, and adopts the pages already here by id.
		saveGraphState(graph.url, { ...forgotten(), deviceKey, deviceName: device.name, server, lastSyncAt: '' });
		logseq.updateSettings({ pairingCode: '' });
		message('paired. Syncing your highlights…');
		if (syncing) followUp = true;
		else void sync({ quiet: false });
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
		await createClient(fetchHttp, graphSettings(graph).server, state.deviceKey).unpair();
	} catch (cause) {
		// Already revoked in ReadMeliora: forget the key anyway.
		if (!(cause instanceof ApiError && cause.status === 401)) {
			message(`could not unpair. ${reason(cause)}`.trim(), 'error');
			return;
		}
	}
	saveGraphState(graph, forgotten());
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

/** The pages that carry the property themselves. */
async function ownPages(property: string): Promise<ResetPage[]> {
	const rows = await logseq.DB.datascriptQuery<unknown>(pageQuery(property));
	return pageList(rows, property).map((page) => ({ ...page, property }));
}

/** Deletes every page the plugin made, on the second run in the same graph. */
async function reset(): Promise<void> {
	const graph = await currentGraph();
	if (!graph || syncing) {
		message('wait for the sync to finish.', 'warning');
		return;
	}
	syncing = true;
	try {
		const pages = [...(await ownPages(ID_PROPERTY)), ...(await ownPages(TEXT_ID_PROPERTY))];
		if (!resetConfirmed(resetAsked, graph, Date.now(), CONFIRM_MS)) {
			resetAsked = { graph, at: Date.now() };
			message(
				`this deletes ${pages.length} synced pages, with anything you wrote on them. Run "ReadMeliora: Reset" again within 30 seconds to confirm.`,
				'warning'
			);
			return;
		}
		resetAsked = null;
		const deleted = await deletePages(pages, graph, {
			currentGraph,
			blocks: pageBlocks,
			deletePage: (name) => logseq.Editor.deletePage(name)
		});
		saveGraphState(graph, { cursor: '', lastSyncAt: '', pendingText: [], texts: [], failed: [], scope: '' });
		message(`deleted ${deleted} pages. The next sync makes them again; unpair to stop that.`);
	} catch (cause) {
		message(`reset did not finish. ${reason(cause)}`.trim(), 'error');
	} finally {
		finishSyncing();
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
		const labels = await createClient(fetchHttp, graphSettings(graph ?? '').server, key).labels();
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
		['get-code', 'Get a pairing code', async () => logseq.App.openExternalLink(pairingPage(readSettings().server, 'logseq'))],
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
		// Now, so what was turned on does not wait for the timer.
		if (['highlights', 'fullText', 'allItems'].some((key) => next[key] === true && previous[key] === false)) {
			if (syncing) followUp = true;
			else void sync({ quiet: true });
		}
		if (next.server !== previous.server) logseq.useSettingsSchema(schema(readSettings().server));
	});
	logseq.App.onCurrentGraphChanged(() => {
		settled = whenIndexed();
		if (syncing) followUp = true;
		else void sync({ quiet: true });
	});
	logseq.beforeunload(async () => {
		if (timer !== null) window.clearInterval(timer);
	});

	const { server } = readSettings();
	if (server !== DEFAULT_SERVER) logseq.useSettingsSchema(schema(server));

	// Templates saved as the default's own text go back to empty, so a later default reaches them.
	const { templates } = readSettings();
	const stored = record(logseq.settings);
	for (const [key, value] of [['nameTemplate', templates.name], ['headerTemplate', templates.header], ['highlightTemplate', templates.highlight]]) {
		if (stored[key] && !value) logseq.updateSettings({ [key]: '' });
	}

	scheduleSync();
	settled = whenIndexed();
	void sync({ quiet: true });
}

logseq.useSettingsSchema(schema(DEFAULT_SERVER));
void logseq.ready(main).catch(console.error);
