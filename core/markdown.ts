// How an Obsidian Highlight Note reads. Pure text work, no Obsidian APIs.
import type { Renderer } from './templates.ts';
import type { ItemText, SyncedNote } from './types.ts';

export const START = '%% readmeliora:start %%';
export const END = '%% readmeliora:end %%';
const HIGHLIGHT = /^%% readmeliora:highlight (\S+) %%$/gm;

/** The front matter property that ties a note to ReadMeliora, so the user can rename or move it. */
export const ID_PROPERTY = 'readmeliora-id';
/** The same for a Library Note. */
export const TEXT_ID_PROPERTY = 'readmeliora-text-id';
export const REMOVED_NOTICE = '*This is no longer in ReadMeliora. Its highlights are kept here.*';
export const EMPTY_NOTICE = '*No highlights left in ReadMeliora.*';
export const DELETED_NOTICE = '*Deleted in ReadMeliora.*';

const MARKER_LINE = /^[ \t]*%% readmeliora:(?:start|end|highlight \S+|text \S+ \S+) %%[ \t\r]*$/gm;

/** Stops a line of the user's text from reading as one of the plugin's markers. */
export function escapeMarkers(text: string): string {
	return text.replace(MARKER_LINE, (line) => line.replaceAll('%%', '\\%\\%'));
}

export type ItemStatus = 'inbox' | 'library' | 'archive';

/** `deleted` is only ever set by the plugin, on a Library Note whose Item was deleted. */
export const DELETED_STATUS = 'deleted';

/** Where the Item is, as ReadMeliora's own lists have it: an unread Item not archived is in the Inbox. */
export function noteStatus(note: SyncedNote): ItemStatus | null {
	if (note.status === null) return null;
	if (note.status === 'archive') return 'archive';
	return note.read ? 'library' : 'inbox';
}

/** Whether a `status` property may be changed: it is empty, or holds a value the plugin sets. */
export function ownStatus(value: unknown): boolean {
	const own: unknown[] = [undefined, null, '', 'inbox', 'library', 'archive', DELETED_STATUS];
	return own.includes(value);
}

/**
 * Front matter properties the plugin owns. Everything else in the front matter is left alone.
 * A value of undefined means the property is deleted.
 */
export function frontMatterFor(note: SyncedNote, server: string): Record<string, unknown> {
	// The feed knows little of a deleted Item, so what the note already says about it stays.
	if (note.removed) return removedFrontMatter(note);
	const owned: Record<string, unknown> = {
		title: note.title,
		source: note.url ?? undefined,
		site: note.site ?? undefined,
		saved: note.savedAt ? note.savedAt.slice(0, 10) : undefined,
		labels: note.labels,
		readmeliora: note.path ? server + note.path : undefined,
		'readmeliora-removed': undefined,
		[ID_PROPERTY]: note.key
	};
	// Only set when known, so a property of the user's with the same name is not deleted.
	const status = noteStatus(note);
	if (status) owned.status = status;
	if (note.type) owned.type = note.type;
	if (note.picture) owned.cover = note.picture;
	if (note.wordCount !== null) owned['word-count'] = note.wordCount;
	return owned;
}

/** A deleted Item is nowhere any more, so its link and status go. Only its Highlights still carry its title. */
function removedFrontMatter(note: SyncedNote): Record<string, unknown> {
	return {
		...(note.highlights.length ? { title: note.title } : {}),
		readmeliora: undefined,
		status: undefined,
		'readmeliora-removed': true,
		[ID_PROPERTY]: note.key
	};
}

/** The whole Managed Section, markers included. `images` holds saved screenshot file names by Highlight id. */
export function managedSection(note: SyncedNote, server: string, images: Map<string, string>, renderer: Renderer): string {
	const blocks = [START];
	const header = renderer.header(note, server);
	if (header) blocks.push(escapeMarkers(header));
	if (note.removed) blocks.push(REMOVED_NOTICE);
	if (!note.highlights.length) blocks.push(EMPTY_NOTICE);
	for (const highlight of note.highlights) {
		const body = renderer.highlight(highlight, note, server, images.get(highlight.id) ?? null);
		blocks.push(`%% readmeliora:highlight ${highlight.id} %%\n${escapeMarkers(body)}`);
	}
	blocks.push(END);
	return blocks.join('\n\n');
}

/** Where a marker stands as a whole line. */
function markerLines(content: string, marker: string): number[] {
	return [...content.matchAll(new RegExp(`^${marker}[ \\t\\r]*$`, 'gm'))].map((match) => match.index);
}

/** The Managed Section of a note, markers included: the first end marker and the last start before it. */
export function findSection(content: string): { start: number; end: number } | null {
	const starts = markerLines(content, START);
	for (const end of markerLines(content, END)) {
		const start = starts.filter((at) => at < end).pop();
		if (start !== undefined) return { start, end: end + END.length };
	}
	return null;
}

/** A start marker whose end marker is gone: where the section stops is not known, so nothing is replaced. */
export function sectionBroken(content: string): boolean {
	return !findSection(content) && markerLines(content, START).length > 0;
}

/** Each Highlight's text in a Managed Section, by Highlight id, without its marker line. */
export function highlightBlocks(section: string): Map<string, string> {
	const found = new Map<string, string>();
	const markers = [...section.matchAll(HIGHLIGHT)];
	markers.forEach((match, i) => {
		const from = match.index + match[0].length;
		const to = i + 1 < markers.length ? markers[i + 1].index : section.length;
		found.set(match[1], section.slice(from, to).replace(END, '').trim());
	});
	return found;
}

/** How many Highlights are new or read differently in `after`. */
export function changedHighlights(before: string, after: string): number {
	const old = highlightBlocks(before);
	return [...highlightBlocks(after)].filter(([id, text]) => old.get(id) !== text).length;
}

/**
 * Replaces the Managed Section, keeping everything around it. Adds one at the end of a note with no start
 * marker, and leaves a note whose end marker is gone as it is.
 */
export function replaceSection(content: string, section: string): string {
	const at = findSection(content);
	if (!at && sectionBroken(content)) return content;
	if (!at) return content.trim() ? `${content.replace(/\s*$/, '')}\n\n${section}\n` : `${section}\n`;
	return content.slice(0, at.start) + section + content.slice(at.end);
}

/**
 * The note's new text. Highlights deleted in ReadMeliora are dropped, or with `keepDeleted` moved
 * below the section once, where they belong to the user.
 */
export function updateNote(content: string, note: SyncedNote, section: string, keepDeleted: boolean): string {
	const at = findSection(content);
	if (!at) return replaceSection(content, section);
	const live = new Set(note.highlights.map((highlight) => highlight.id));
	const kept = keepDeleted
		? [...highlightBlocks(content.slice(at.start, at.end))].filter(([id]) => !live.has(id)).map(([, text]) => `${DELETED_NOTICE}\n\n${text}`)
		: [];
	const after = content.slice(at.end);
	const moved = kept.length ? `\n\n${kept.join('\n\n')}` : '';
	return content.slice(0, at.start) + section + moved + after;
}

/** The full text as written to a note, saying so first when the server cut it short. */
export function fullText(text: ItemText, server: string): string {
	if (!text.truncated) return text.markdown;
	const link = text.id ? `${server}/app/library/${encodeURIComponent(text.id)}` : server;
	return `*This text was cut short. [Read all of it in ReadMeliora](${link}).*\n\n${text.markdown}`;
}
