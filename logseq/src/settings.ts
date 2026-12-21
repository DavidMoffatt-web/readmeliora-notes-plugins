// The plugin's settings. Pairing and sync state are kept per graph: each graph is its own Paired Device.
import '@logseq/libs';
import type { SettingSchemaDesc } from '@logseq/libs/dist/LSPlugin';
import { labelList, type NoteFilter } from '../../core/filters.ts';
import { cleanFolder } from '../../core/naming.ts';
import { record } from '../../core/parse.ts';
import {
	DEFAULT_SERVER,
	FEEDBACK_EMAIL,
	SYNC_INTERVALS,
	cleanServer,
	pairingPage,
	readFailed,
	readPendingText,
	readTexts,
	packPendingText,
	packTexts,
	templateSetting
} from '../../core/settings.ts';
import { DEFAULT_HEADER_TEMPLATE, DEFAULT_NAME_TEMPLATE, LOGSEQ_HIGHLIGHT_TEMPLATE, type Templates } from '../../core/templates.ts';
import type { DeletedHighlights, FailedNote, PendingText, TextState } from '../../core/types.ts';

export interface Settings {
	server: string;
	folder: string;
	highlights: boolean;
	syncMinutes: number;
	deletedHighlights: DeletedHighlights;
	filter: NoteFilter;
	fullText: boolean;
	allItems: boolean;
	dailyNote: boolean;
	templates: Templates;
}

export interface GraphState {
	/** Empty when the graph is not paired. */
	deviceKey: string;
	deviceName: string;
	/** The server it paired with, which its Device Key is only ever sent to. */
	server: string;
	cursor: string;
	lastSyncAt: string;
	pendingText: PendingText[];
	texts: TextState[];
	scope: string;
	failed: FailedNote[];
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

/** Settings can only hold fields, but Logseq shows a description as HTML, so the button is a link in it. */
const pairingDescription = (server: string) =>
	`<a href="${pairingPage(server, 'logseq')}" class="button" style="display: inline-block; margin: 4px 0; padding: 4px 12px; border: 1px solid; border-radius: 4px">Get a code</a><br>Opens ReadMeliora in your browser. Enter the code here to pair the graph that is open.`;

/** The settings page, whose Get a code button goes to `server`. */
export const schema = (server: string): SettingSchemaDesc[] => [
	setting('status', 'heading', 'Experimental', `We don't use Logseq ourselves, so tell us what works and what doesn't: ${FEEDBACK_EMAIL}`, null),
	setting('pairingCode', 'string', 'Pairing code', pairingDescription(server), ''),
	setting('folder', 'string', 'Page namespace', 'New pages are made under its Highlights and Library namespaces. Pages you rename keep syncing.', 'ReadMeliora'),
	setting('highlights', 'boolean', 'Highlights', 'One page for each article with highlights, under Highlights.', true),
	setting('fullText', 'boolean', 'Full text of highlighted articles', 'Saves those articles under Library. Always on while Sync all items is on.', false),
	setting('allItems', 'boolean', 'Sync all items', 'Saves everything in your Inbox, Library and Archive under Library, with its text. Up to 1,000 texts a day; the rest follow on later days.', false),
	setting('syncMinutes', 'enum', 'Sync automatically', 'Also syncs when Logseq opens, and whenever you run "Sync now".', 'Every 30 minutes', {
		enumChoices: INTERVAL_LABELS,
		enumPicker: 'select'
	}),
	setting('deletedHighlights', 'enum', 'Deleted in ReadMeliora', "remove: take a deleted highlight's block out, and delete the Library page of a deleted article unless you have written on it. keep: leave both, the block marked readmeliora-deleted and the page with the status deleted.", 'remove', {
		enumChoices: ['remove', 'keep'],
		enumPicker: 'select'
	}),
	setting('labelFilter', 'string', 'Only these labels', 'Label names separated by commas. Empty means everything. Run "Resync all" after a change.', ''),
	setting('onlyWithNotes', 'boolean', 'Only Items with notes', 'Leave out highlight pages whose highlights have no notes; Library pages are not affected. Run "Resync all" after a change.', false),
	setting('dailyNote', 'boolean', "Add syncs to today's journal", "After a sync that changes something, add one line to today's journal with links to the pages that changed.", false),
	setting('nameTemplate', 'string', 'Page name template', `Empty uses the default, ${DEFAULT_NAME_TEMPLATE}. Nunjucks (Jinja2 syntax); variables are listed in the README.`, ''),
	setting('headerTemplate', 'string', 'Header template', 'A block at the top of the page. Empty uses the default, which is none.', '', { inputAs: 'textarea' }),
	setting('highlightTemplate', 'string', 'Highlight template', 'Each highlight block; the note goes in a block under it. Empty uses the default, shown in the README.', '', { inputAs: 'textarea' }),
	setting('server', 'string', 'ReadMeliora address', 'Only change this to pair with a test server. A paired graph keeps the address it paired with.', DEFAULT_SERVER)
];

const text = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

export function readSettings(): Settings {
	const stored = record(logseq.settings);
	return {
		server: cleanServer(text(stored.server)),
		folder: cleanFolder(text(stored.folder)),
		highlights: stored.highlights !== false,
		syncMinutes: SYNC_INTERVALS.find(([, label]) => label === stored.syncMinutes)?.[0] ?? 30,
		deletedHighlights: stored.deletedHighlights === 'keep' ? 'keep' : 'remove',
		filter: { labels: labelList(text(stored.labelFilter)), onlyWithNotes: stored.onlyWithNotes === true },
		fullText: stored.fullText === true,
		allItems: stored.allItems === true,
		dailyNote: stored.dailyNote === true,
		templates: {
			name: templateSetting(stored.nameTemplate, DEFAULT_NAME_TEMPLATE),
			header: templateSetting(stored.headerTemplate, DEFAULT_HEADER_TEMPLATE),
			highlight: templateSetting(stored.highlightTemplate, LOGSEQ_HIGHLIGHT_TEMPLATE)
		}
	};
}

/** The state of every graph, held here because Logseq saves settings a moment after being told to. */
const graphs = new Map<string, GraphState>();

export function graphState(graph: string): GraphState {
	let state = graphs.get(graph);
	if (!state) {
		const stored = record(record(record(logseq.settings).graphs)[graph]);
		state = {
			deviceKey: text(stored.deviceKey),
			deviceName: text(stored.deviceName),
			server: text(stored.server),
			cursor: text(stored.cursor),
			lastSyncAt: text(stored.lastSyncAt),
			pendingText: readPendingText(stored.pendingText),
			texts: readTexts(stored.texts),
			scope: text(stored.scope),
			failed: readFailed(stored.failed)
		};
		graphs.set(graph, state);
	}
	return state;
}

export function saveGraphState(graph: string, changes: Partial<GraphState>): void {
	const state = Object.assign(graphState(graph), changes);
	// The per-Item lists are made small: a library has thousands, and this is saved often.
	const stored = { ...state, pendingText: packPendingText(state.pendingText), texts: packTexts(state.texts) };
	logseq.updateSettings({ graphs: { [graph]: stored } });
}

/** The settings with the server the graph paired with, which editing the address does not change. */
export function graphSettings(graph: string): Settings {
	const settings = readSettings();
	const { server, deviceKey } = graphState(graph);
	if (server) return { ...settings, server };
	if (deviceKey) saveGraphState(graph, { server: settings.server });
	return settings;
}
