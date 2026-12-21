// File, page and folder names.
import type { NoteType, SyncedNote } from './types.ts';

/** A title as a file or page name: no characters the notes apps or file systems refuse, and not too long. */
export function fileNameFor(title: string): string {
	const cleaned = title
		.replace(/[\\/:*?"<>|#^[\]]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^\.+/, '')
		.slice(0, 100)
		.trim();
	return cleaned || 'Untitled';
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

/** `name`, or `name 2`, `name 3`…: the first that is not taken. */
export async function freeName(name: string, taken: (candidate: string) => boolean | Promise<boolean>): Promise<string> {
	for (let n = 1; ; n += 1) {
		const candidate = n === 1 ? name : `${name} ${n}`;
		if (!(await taken(candidate))) return candidate;
	}
}
