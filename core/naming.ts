// File, page and folder names.
import type { NoteType, SyncedNote } from './types.ts';

const NAME_CHARACTERS = 100;
/** A file name may be 255 bytes, and needs room for a number and `.md`. */
const NAME_BYTES = 180;

/** As many whole characters as fit both limits. */
function shorten(name: string): string {
	const encoder = new TextEncoder();
	let kept = '';
	let bytes = 0;
	let count = 0;
	for (const character of name) {
		bytes += encoder.encode(character).length;
		count += 1;
		if (count > NAME_CHARACTERS || bytes > NAME_BYTES) break;
		kept += character;
	}
	return kept;
}

/** A title as a file or page name: no characters the notes apps or file systems refuse, and not too long. */
export function fileNameFor(title: string): string {
	const cleaned = title
		.replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^\.+/, '');
	return shorten(cleaned).trim() || 'Untitled';
}

/** A folder or page namespace as typed: no leading, trailing or doubled slashes. */
export function cleanFolder(value: string, fallback = 'ReadMeliora'): string {
	const parts = value
		.split(/[\\/]+/)
		.map((part) => part.trim())
		.filter((part) => part && part !== '.' && part !== '..');
	return parts.join('/') || fallback;
}

export const TYPE_FOLDERS: Record<NoteType, string> = {
	article: 'Articles',
	pdf: 'PDFs',
	book: 'Books',
	video: 'Videos',
	email: 'Emails',
	other: 'Other'
};

export const PAGE_FOLDER = 'Web pages';
export const TEXT_FOLDER = 'Full text';

/** The type folder for a new note, or null when its kind is not known. */
export function typeFolder(note: SyncedNote): string | null {
	if (note.kind === 'page') return PAGE_FOLDER;
	return note.type ? TYPE_FOLDERS[note.type] : null;
}

/** Where a new note goes: the base folder, then its type folder when those are on. */
export function folderFor(note: SyncedNote, base: string, typeFolders: boolean): string {
	const folder = cleanFolder(base);
	const sub = typeFolders ? typeFolder(note) : null;
	return sub ? `${folder}/${sub}` : folder;
}

/** What is at a candidate name: nothing, the note being placed (by its id), or something else. */
export type Occupant = 'free' | 'same' | 'taken';

/**
 * `name`, or `name 2`, `name 3`…: the first that is free, or that already holds this note, which is
 * then adopted rather than made twice.
 */
export async function placeName(
	name: string,
	at: (candidate: string) => Occupant | Promise<Occupant>
): Promise<{ name: string; adopt: boolean }> {
	for (let n = 1; ; n += 1) {
		const candidate = n === 1 ? name : `${name} ${n}`;
		const occupant = await at(candidate);
		if (occupant !== 'taken') return { name: candidate, adopt: occupant === 'same' };
	}
}

/** The entry whose name matches, ignoring case, as the file systems Obsidian runs on mostly do. */
export function findIgnoringCase<T extends { name: string }>(entries: readonly T[], name: string): T | undefined {
	const wanted = name.toLowerCase();
	return entries.find((entry) => entry.name.toLowerCase() === wanted);
}
