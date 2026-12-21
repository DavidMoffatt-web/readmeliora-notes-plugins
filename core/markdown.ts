// How an Obsidian Highlight Note reads. Pure text work, no Obsidian APIs.
import type { Renderer } from './templates.ts';
import type { SyncedNote } from './types.ts';

export const START = '%% readmeliora:start %%';
export const END = '%% readmeliora:end %%';
const HIGHLIGHT = /^%% readmeliora:highlight (\S+) %%$/gm;

/** The front matter property that ties a note to ReadMeliora, so the user can rename or move it. */
export const ID_PROPERTY = 'readmeliora-id';
/** The same for a full text note. */
export const TEXT_ID_PROPERTY = 'readmeliora-text-id';
export const REMOVED_NOTICE = '*This is no longer in ReadMeliora. Its highlights are kept here.*';
export const EMPTY_NOTICE = '*No highlights left in ReadMeliora.*';

/**
 * Front matter properties the plugin owns. Everything else in the front matter is left alone.
 * A value of undefined means the property is deleted.
 */
export function frontMatterFor(note: SyncedNote, server: string): Record<string, unknown> {
	const owned: Record<string, unknown> = {
		title: note.title,
		source: note.url ?? undefined,
		site: note.site ?? undefined,
		saved: note.savedAt ? note.savedAt.slice(0, 10) : undefined,
		labels: note.labels,
		readmeliora: note.path ? server + note.path : undefined,
		'readmeliora-removed': note.removed || undefined,
		[ID_PROPERTY]: note.key
	};
	// Only set when known, so a property of the user's with the same name is not deleted.
	if (note.type) owned.type = note.type;
	if (note.picture) owned.cover = note.picture;
	if (note.wordCount !== null) owned['word-count'] = note.wordCount;
	return owned;
}

/** The whole Managed Section, markers included. `images` holds saved screenshot file names by Highlight id. */
export function managedSection(note: SyncedNote, server: string, images: Map<string, string>, renderer: Renderer): string {
	const blocks = [START];
	const header = renderer.header(note, server);
	if (header) blocks.push(header);
	if (note.removed) blocks.push(REMOVED_NOTICE);
	if (!note.highlights.length) blocks.push(EMPTY_NOTICE);
	for (const highlight of note.highlights) {
		const body = renderer.highlight(highlight, note, server, images.get(highlight.id) ?? null);
		blocks.push(`%% readmeliora:highlight ${highlight.id} %%\n${body}`);
	}
	blocks.push(END);
	return blocks.join('\n\n');
}

/** The Managed Section of a note, markers included, or null when its markers are gone. */
export function findSection(content: string): { start: number; end: number } | null {
	const start = content.indexOf(START);
	if (start === -1) return null;
	const end = content.indexOf(END, start);
	if (end === -1) return null;
	return { start, end: end + END.length };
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

/** Replaces the Managed Section, keeping everything around it; adds one at the end when the markers are gone. */
export function replaceSection(content: string, section: string): string {
	const at = findSection(content);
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
		? [...highlightBlocks(content.slice(at.start, at.end))].filter(([id]) => !live.has(id)).map(([, text]) => text)
		: [];
	const after = content.slice(at.end);
	const moved = kept.length ? `\n\n${kept.join('\n\n')}` : '';
	return content.slice(0, at.start) + section + moved + after;
}

/** The Managed Section of a full text note. */
export function textSection(markdown: string): string {
	return `${START}\n\n${markdown.trim()}\n\n${END}`;
}
