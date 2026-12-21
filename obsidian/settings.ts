import { DEFAULT_SERVER } from '../core/settings.ts';
import { DEFAULT_HEADER_TEMPLATE, DEFAULT_NAME_TEMPLATE, OBSIDIAN_HIGHLIGHT_TEMPLATE } from '../core/templates.ts';
import type { DeletedHighlights, PendingText } from '../core/types.ts';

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
	nameTemplate: DEFAULT_NAME_TEMPLATE,
	headerTemplate: DEFAULT_HEADER_TEMPLATE,
	highlightTemplate: OBSIDIAN_HIGHLIGHT_TEMPLATE,
	syncMinutes: 30,
	deletedHighlights: 'remove',
	labelFilter: [],
	onlyWithNotes: false,
	fullText: false,
	pendingText: [],
	dailyNote: false,
	cursor: '',
	lastSyncAt: ''
};
