// The plugin's settings. Pairing and sync state are kept per graph: each graph is its own Paired Device.
import '@logseq/libs';
import type { SettingSchemaDesc } from '@logseq/libs/dist/LSPlugin';
import { labelList, type NoteFilter } from '../../core/filters.ts';
import { cleanFolder } from '../../core/naming.ts';
import { record } from '../../core/parse.ts';
import { DEFAULT_SERVER, SYNC_INTERVALS, cleanServer } from '../../core/settings.ts';
import { DEFAULT_HEADER_TEMPLATE, DEFAULT_NAME_TEMPLATE, LOGSEQ_HIGHLIGHT_TEMPLATE, type Templates } from '../../core/templates.ts';
import type { DeletedHighlights, PendingText } from '../../core/types.ts';

export interface Settings {
	server: string;
	folder: string;
	typeFolders: boolean;
	syncMinutes: number;
	deletedHighlights: DeletedHighlights;
	filter: NoteFilter;
	fullText: boolean;
	dailyNote: boolean;
	templates: Templates;
}

export interface GraphState {
	/** Empty when the graph is not paired. */
	deviceKey: string;
	deviceName: string;
	cursor: string;
	lastSyncAt: string;
	pendingText: PendingText[];
}

const INTERVAL_LABELS = SYNC_INTERVALS.map(([, label]) => label);

const setting = (
	key: string,
	type: SettingSchemaDesc['type'],
	title: string,
	description: string,
	value: SettingSchemaDesc['default'],
	extra: Partial<SettingSchemaDesc> = {}
): SettingSchemaDesc => ({ key, type, title, description, default: value, ...extra });

export const SCHEMA: SettingSchemaDesc[] = [
	setting('pairingCode', 'string', 'Pairing code', 'In ReadMeliora, open Settings › Devices, choose Get a pairing code, and enter it here. This pairs the graph that is open.', ''),
	setting('folder', 'string', 'Page namespace', 'New highlight pages are made under this. Pages you rename keep syncing.', 'ReadMeliora'),
	setting('typeFolders', 'boolean', 'Namespaces by type', 'Put new pages under Articles, PDFs, Books, Videos, Emails, Web pages or Other.', true),
	setting('syncMinutes', 'enum', 'Sync automatically', 'Also syncs when Logseq opens, and whenever you run "Sync now".', 'Every 30 minutes', {
		enumChoices: INTERVAL_LABELS,
		enumPicker: 'select'
	}),
	setting('deletedHighlights', 'enum', 'Highlights deleted in ReadMeliora', 'remove: take the block out. keep: leave it, marked readmeliora-deleted.', 'remove', {
		enumChoices: ['remove', 'keep'],
		enumPicker: 'select'
	}),
	setting('labelFilter', 'string', 'Only these labels', 'Label names separated by commas. Empty means everything. Run "Resync all" after a change.', ''),
	setting('onlyWithNotes', 'boolean', 'Only Items with notes', 'Leave out Items whose highlights have no notes. Run "Resync all" after a change.', false),
	setting('fullText', 'boolean', 'Full article text', 'Also save the whole text under "Full text", for new pages and on resync.', false),
	setting('dailyNote', 'boolean', "Add syncs to today's journal", 'One line linking the pages that changed.', false),
	setting('nameTemplate', 'string', 'Page name template', 'Nunjucks (Jinja2 syntax). Variables are listed in the README.', DEFAULT_NAME_TEMPLATE),
	setting('headerTemplate', 'string', 'Header template', 'A block at the top of the page.', DEFAULT_HEADER_TEMPLATE, { inputAs: 'textarea' }),
	setting('highlightTemplate', 'string', 'Highlight template', 'Each highlight block. The note goes in a block under it.', LOGSEQ_HIGHLIGHT_TEMPLATE, { inputAs: 'textarea' }),
	setting('server', 'string', 'ReadMeliora address', 'Only change this to pair with a test server.', DEFAULT_SERVER)
];

const text = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

export function readSettings(): Settings {
	const stored = record(logseq.settings);
	return {
		server: cleanServer(text(stored.server)),
		folder: cleanFolder(text(stored.folder)),
		typeFolders: stored.typeFolders !== false,
		syncMinutes: SYNC_INTERVALS.find(([, label]) => label === stored.syncMinutes)?.[0] ?? 30,
		deletedHighlights: stored.deletedHighlights === 'keep' ? 'keep' : 'remove',
		filter: { labels: labelList(text(stored.labelFilter)), onlyWithNotes: stored.onlyWithNotes === true },
		fullText: stored.fullText === true,
		dailyNote: stored.dailyNote === true,
		templates: {
			name: text(stored.nameTemplate),
			header: text(stored.headerTemplate),
			highlight: text(stored.highlightTemplate)
		}
	};
}

/** The state of every graph, held here because Logseq saves settings a moment after being told to. */
const graphs = new Map<string, GraphState>();

export function graphState(graph: string): GraphState {
	let state = graphs.get(graph);
	if (!state) {
		const stored = record(record(record(logseq.settings).graphs)[graph]);
		const pending = Array.isArray(stored.pendingText) ? stored.pendingText.map(record) : [];
		state = {
			deviceKey: text(stored.deviceKey),
			deviceName: text(stored.deviceName),
			cursor: text(stored.cursor),
			lastSyncAt: text(stored.lastSyncAt),
			pendingText: pending.map((entry) => ({ key: text(entry.key), path: text(entry.path) })).filter((entry) => entry.key && entry.path)
		};
		graphs.set(graph, state);
	}
	return state;
}

export function saveGraphState(graph: string, changes: Partial<GraphState>): void {
	const state = Object.assign(graphState(graph), changes);
	logseq.updateSettings({ graphs: { [graph]: { ...state } } });
}
