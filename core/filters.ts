// Which Highlight Notes get created.
import type { SyncedNote } from './types.ts';

export interface NoteFilter {
	/** Label names; empty means every Item. */
	labels: string[];
	onlyWithNotes: boolean;
}

/** A comma-separated setting as Label names. */
export function labelList(value: string): string[] {
	return value
		.split(',')
		.map((name) => name.trim())
		.filter(Boolean);
}

/** The Label filter, which Highlight Notes and Library Notes share. */
export function matchesLabels(note: SyncedNote, labels: string[]): boolean {
	if (!labels.length) return true;
	const wanted = new Set(labels.map((name) => name.toLowerCase()));
	return note.labels.some((name) => wanted.has(name.toLowerCase()));
}

/** Whether a Highlight Note is made. */
export function matchesFilter(note: SyncedNote, filter: NoteFilter): boolean {
	if (!matchesLabels(note, filter.labels)) return false;
	if (filter.onlyWithNotes && !note.highlights.some((highlight) => highlight.note.trim())) return false;
	return true;
}
