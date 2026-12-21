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

export function matchesFilter(note: SyncedNote, filter: NoteFilter): boolean {
	if (filter.labels.length) {
		const wanted = new Set(filter.labels.map((name) => name.toLowerCase()));
		if (!note.labels.some((name) => wanted.has(name.toLowerCase()))) return false;
	}
	if (filter.onlyWithNotes && !note.highlights.some((highlight) => highlight.note.trim())) return false;
	return true;
}
