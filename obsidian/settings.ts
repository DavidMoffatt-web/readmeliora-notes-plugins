import { cleanFolder } from '../core/naming.ts';
import { record } from '../core/parse.ts';
import {
	DEFAULT_SERVER,
	SYNC_INTERVALS,
	cleanServer,
	readFailed,
	readPendingText,
	readTexts,
	templateSetting
} from '../core/settings.ts';
import { DEFAULT_HEADER_TEMPLATE, DEFAULT_NAME_TEMPLATE, OBSIDIAN_HIGHLIGHT_TEMPLATE } from '../core/templates.ts';
import type { DeletedHighlights, FailedNote, PendingText, TextState } from '../core/types.ts';

export interface ReadMelioraSettings {
	/** ReadMeliora address, without a trailing slash. */
	server: string;
	/** Device Key from pairing; empty when the vault is not connected. */
	deviceKey: string;
	/** Name this vault shows under Settings › Devices in ReadMeliora. */
	deviceName: string;
	/** Folder that new Highlight Notes are created in. */
	folder: string;
	/** Whether new notes go into a folder for their type. */
	typeFolders: boolean;
	/** Templates; empty means the default. */
	nameTemplate: string;
	headerTemplate: string;
	highlightTemplate: string;
	/** Minutes between automatic syncs; 0 turns automatic sync off. */
	syncMinutes: number;
	deletedHighlights: DeletedHighlights;
	/** Only make notes for Items with one of these Labels; empty means all. */
	labelFilter: string[];
	onlyWithNotes: boolean;
	fullText: boolean;
	/** Full texts still to fetch. */
	pendingText: PendingText[];
	/** The full texts already saved. */
	texts: TextState[];
	/** Whether the notes from before full text was turned on have been gone through for theirs. */
	textBackfilled: boolean;
	/** Notes to try again. */
	failed: FailedNote[];
	dailyNote: boolean;
	/** Where the last sync stopped, from the server; empty before the first sync. */
	cursor: string;
	/** When the last sync finished (ISO time); empty before the first sync. */
	lastSyncAt: string;
}

export const DEFAULT_SETTINGS: ReadMelioraSettings = {
	server: DEFAULT_SERVER,
	deviceKey: '',
	deviceName: '',
	folder: 'ReadMeliora',
	typeFolders: true,
	nameTemplate: '',
	headerTemplate: '',
	highlightTemplate: '',
	syncMinutes: 30,
	deletedHighlights: 'remove',
	labelFilter: [],
	onlyWithNotes: false,
	fullText: false,
	pendingText: [],
	texts: [],
	textBackfilled: false,
	failed: [],
	dailyNote: false,
	cursor: '',
	lastSyncAt: ''
};

/** The stored settings, each field checked. Null data is a fresh install. */
export function readSettings(data: unknown): ReadMelioraSettings {
	const stored = record(data);
	const fresh = data === null || data === undefined;
	const text = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback);
	const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
	return {
		server: cleanServer(text(stored.server)),
		deviceKey: text(stored.deviceKey),
		deviceName: text(stored.deviceName),
		folder: cleanFolder(text(stored.folder)),
		// 0.2.0 kept every note in one folder, so an upgrade stays that way.
		typeFolders: flag(stored.typeFolders, fresh),
		nameTemplate: templateSetting(stored.nameTemplate, DEFAULT_NAME_TEMPLATE),
		headerTemplate: templateSetting(stored.headerTemplate, DEFAULT_HEADER_TEMPLATE),
		highlightTemplate: templateSetting(stored.highlightTemplate, OBSIDIAN_HIGHLIGHT_TEMPLATE),
		syncMinutes: SYNC_INTERVALS.find(([minutes]) => minutes === stored.syncMinutes)?.[0] ?? DEFAULT_SETTINGS.syncMinutes,
		deletedHighlights: stored.deletedHighlights === 'keep' ? 'keep' : 'remove',
		labelFilter: Array.isArray(stored.labelFilter) ? stored.labelFilter.filter((v): v is string => typeof v === 'string') : [],
		onlyWithNotes: flag(stored.onlyWithNotes, false),
		fullText: flag(stored.fullText, false),
		pendingText: readPendingText(stored.pendingText),
		texts: readTexts(stored.texts),
		textBackfilled: flag(stored.textBackfilled, false),
		failed: readFailed(stored.failed),
		dailyNote: flag(stored.dailyNote, false),
		cursor: text(stored.cursor),
		lastSyncAt: text(stored.lastSyncAt)
	};
}
