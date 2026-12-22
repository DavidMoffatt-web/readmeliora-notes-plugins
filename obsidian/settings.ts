import { cleanFolder } from '../core/naming.ts';
import { record } from '../core/parse.ts';
import {
	DEFAULT_SERVER,
	SYNC_INTERVALS,
	cleanServer,
	templateSetting
} from '../core/settings.ts';
import { emptyState, packState, readState, type SyncState } from '../core/state.ts';
import { DEFAULT_HEADER_TEMPLATE, DEFAULT_NAME_TEMPLATE, OBSIDIAN_HIGHLIGHT_TEMPLATE } from '../core/templates.ts';
import type { DeletedHighlights } from '../core/types.ts';

/** The user's choices, and the vault's pairing and sync state beside them, as data.json holds both. */
export interface ReadMelioraSettings extends SyncState {
	/** ReadMeliora address, without a trailing slash. */
	server: string;
	/** Folder that new notes are created in, under Highlights/ and Library/. */
	folder: string;
	/** Whether a Highlight Note is made for each article with Highlights. */
	highlights: boolean;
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
	/** Library Notes for highlighted articles. */
	fullText: boolean;
	/** Library Notes, with their text, for every Item. */
	allItems: boolean;
	dailyNote: boolean;
}

export const DEFAULT_SETTINGS: ReadMelioraSettings = {
	...emptyState(),
	server: DEFAULT_SERVER,
	folder: 'ReadMeliora',
	highlights: true,
	nameTemplate: '',
	headerTemplate: '',
	highlightTemplate: '',
	syncMinutes: 30,
	deletedHighlights: 'remove',
	labelFilter: [],
	onlyWithNotes: false,
	fullText: false,
	allItems: false,
	dailyNote: false
};

/** The stored settings, each field checked. Null data is a fresh install. */
export function readSettings(data: unknown): ReadMelioraSettings {
	const stored = record(data);
	const text = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback);
	const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
	return {
		...readState(stored),
		server: cleanServer(text(stored.server)),
		folder: cleanFolder(text(stored.folder)),
		highlights: flag(stored.highlights, true),
		nameTemplate: templateSetting(stored.nameTemplate, DEFAULT_NAME_TEMPLATE),
		headerTemplate: templateSetting(stored.headerTemplate, DEFAULT_HEADER_TEMPLATE),
		highlightTemplate: templateSetting(stored.highlightTemplate, OBSIDIAN_HIGHLIGHT_TEMPLATE),
		syncMinutes: SYNC_INTERVALS.find(([minutes]) => minutes === stored.syncMinutes)?.[0] ?? DEFAULT_SETTINGS.syncMinutes,
		deletedHighlights: stored.deletedHighlights === 'keep' ? 'keep' : 'remove',
		labelFilter: Array.isArray(stored.labelFilter) ? stored.labelFilter.filter((v): v is string => typeof v === 'string') : [],
		onlyWithNotes: flag(stored.onlyWithNotes, false),
		fullText: flag(stored.fullText, false),
		allItems: flag(stored.allItems, false),
		dailyNote: flag(stored.dailyNote, false)
	};
}

/** The settings as stored. */
export function storedSettings(settings: ReadMelioraSettings): Record<string, unknown> {
	return packState(settings);
}
