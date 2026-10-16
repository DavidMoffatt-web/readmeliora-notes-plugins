// How a Highlight Note reads. Pure text work, no Obsidian APIs, so it is easy to reason about.
import type { SyncedHighlight, SyncedNote } from './api';

export const START = '%% readmeliora:start %%';
export const END = '%% readmeliora:end %%';
const HIGHLIGHT = /^%% readmeliora:highlight (\S+) %%$/gm;

/** The front matter property that ties a note to ReadMeliora, so the user can rename or move it. */
export const ID_PROPERTY = 'readmeliora-id';

const COLORS = new Set(['yellow', 'green', 'blue', 'pink']);

/** A title as a file name: no characters Obsidian or the file system refuse, and not too long. */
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

/** Front matter properties the plugin owns. Everything else in the front matter is left alone. */
export function frontMatterFor(note: SyncedNote, server: string): Record<string, unknown> {
	return {
		title: note.title,
		source: note.url ?? undefined,
		site: note.site ?? undefined,
		saved: note.savedAt ? note.savedAt.slice(0, 10) : undefined,
		labels: note.labels,
		readmeliora: note.path ? server + note.path : undefined,
		'readmeliora-removed': note.removed || undefined,
		[ID_PROPERTY]: note.key
	};
}

function quoteLines(text: string): string {
	return text
		.split('\n')
		.map((line) => (line.trim() ? `> ${line}` : '>'))
		.join('\n');
}

/**
 * One Highlight: a callout in its colour, titled with a link back to ReadMeliora, then the note and
 * tags beneath. `image` is the vault file a screenshot was saved as, when there is one.
 */
export function highlightBlock(highlight: SyncedHighlight, server: string, image: string | null): string {
	const color = COLORS.has(highlight.color) ? highlight.color : 'yellow';
	const parts = [];
	if (highlight.page) parts.push(`Page ${highlight.page}`);
	parts.push(highlight.path ? `[Open in ReadMeliora](${server}${highlight.path})` : 'Highlight');
	const body = image ? `![[${image}]]` : highlight.excerpt.trim() || (highlight.image ? '(Screenshot not downloaded yet)' : '');
	const lines = [`%% readmeliora:highlight ${highlight.id} %%`, `> [!rm-${color}] ${parts.join(' · ')}`];
	if (body) lines.push(quoteLines(body));
	if (highlight.note.trim()) lines.push('', highlight.note.trim());
	if (highlight.tags.length) lines.push('', `Tags: ${highlight.tags.join(', ')}`);
	return lines.join('\n');
}

/** The whole Managed Section, markers included. */
export function managedSection(note: SyncedNote, server: string, images: Map<string, string>): string {
	const blocks = [START];
	if (note.removed) blocks.push('*This is no longer in ReadMeliora. Its highlights are kept here.*');
	if (!note.highlights.length) blocks.push('*No highlights left in ReadMeliora.*');
	for (const highlight of note.highlights) blocks.push(highlightBlock(highlight, server, images.get(highlight.id) ?? null));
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
		const from = (match.index ?? 0) + match[0].length;
		const to = i + 1 < markers.length ? (markers[i + 1].index ?? section.length) : section.length;
		found.set(match[1], section.slice(from, to).replace(END, '').trim());
	});
	return found;
}

/**
 * The note's new text: the Managed Section replaced, and everything around it kept. Highlights
 * deleted in ReadMeliora are dropped, or with `keepDeleted` moved below the section once, where they
 * belong to the user. A note whose markers were removed gets a fresh section at the end.
 */
export function updateNote(content: string, note: SyncedNote, section: string, keepDeleted: boolean): string {
	const at = findSection(content);
	if (!at) return `${content.replace(/\s*$/, '')}\n\n${section}\n`;
	const live = new Set(note.highlights.map((highlight) => highlight.id));
	const kept = keepDeleted
		? [...highlightBlocks(content.slice(at.start, at.end))].filter(([id]) => !live.has(id)).map(([, text]) => text)
		: [];
	const after = content.slice(at.end);
	const moved = kept.length ? `\n\n${kept.join('\n\n')}` : '';
	return content.slice(0, at.start) + section + moved + after;
}
