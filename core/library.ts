// The Library Note: an Item's details and text. Pure text work, shared by both plugins.
import {
	DELETED_NOTICE,
	END,
	START,
	TEXT_ID_PROPERTY,
	escapeMarkers,
	findSection,
	frontMatterFor,
	fullText,
	ownStatus,
	replaceSection
} from './markdown.ts';
import type { ItemText, SyncedNote } from './types.ts';

export const TEXT_WAITING = 'The text has not been fetched yet.';

/** The properties on a Highlight Note and a Library Note that link each to the other. */
export const FULL_TEXT_LINK = 'full-text';
export const HIGHLIGHTS_LINK = 'highlights';

/** Where an Item's text is; the server's own `textPath` is not stored, as it follows from the key. */
export const textPathFor = (key: string): string => `/api/sync/items/${encodeURIComponent(key.slice(key.indexOf(':') + 1))}/text`;

export const itemLink = (note: Pick<SyncedNote, 'path' | 'itemId'>, server: string): string =>
	server + (note.path ?? `/app/library/${encodeURIComponent(note.itemId ?? '')}`);

const openLink = (note: Pick<SyncedNote, 'path' | 'itemId'>, server: string): string =>
	`[Open in ReadMeliora](${itemLink(note, server)})`;

/** The full text as written to a note, or a link to the Item when the text is empty. */
export function textOrLink(text: ItemText, key: string, server: string): string {
	const markdown = fullText(text, server);
	return markdown.trim() ? markdown : openLink({ path: null, itemId: key.slice(key.indexOf(':') + 1) }, server);
}

/** What stands in for the text: it is on its way, or the Item has none. */
export function placeholder(note: SyncedNote, server: string): { state: 'waiting' | 'none'; body: string } {
	return note.textPath
		? { state: 'waiting', body: TEXT_WAITING }
		: { state: 'none', body: openLink(note, server) };
}

/** A Library Note's properties: a Highlight Note's, with its own id. */
export function libraryFrontMatter(note: SyncedNote, server: string): Record<string, unknown> {
	const owned = frontMatterFor(note, server);
	delete owned['readmeliora-id'];
	delete owned['readmeliora-removed'];
	owned[TEXT_ID_PROPERTY] = note.key;
	return owned;
}

/** Every property a Library Note can have from the plugin. */
const LIBRARY_PROPERTIES = new Set([
	'title',
	'source',
	'site',
	'saved',
	'labels',
	'readmeliora',
	'type',
	'cover',
	'word-count',
	'status',
	TEXT_ID_PROPERTY,
	HIGHLIGHTS_LINK
]);

export type SectionState = 'text' | 'waiting' | 'none' | 'deleted';

const TEXT_MARKER = /^%% readmeliora:text (text|waiting|none|deleted) ([0-9a-f]{8}) %%[ \t\r]*$/m;

/** FNV-1a, ignoring the line ends and trailing spaces an editor may change. */
export function hash(value: string): string {
	const clean = value.replace(/\r/g, '').replace(/[ \t]+$/gm, '').trim();
	let result = 0x811c9dc5;
	for (let i = 0; i < clean.length; i += 1) result = Math.imul(result ^ clean.charCodeAt(i), 0x01000193);
	return (result >>> 0).toString(16).padStart(8, '0');
}

/** A Library Note's Managed Section. The marker under the start says what it holds, as it was written. */
export function textSection(markdown: string, state: SectionState = 'text'): string {
	const body = escapeMarkers(markdown.trim());
	return `${START}\n\n%% readmeliora:text ${state} ${hash(body)} %%\n\n${body}\n\n${END}`;
}

export interface SectionRead {
	/** A section without the marker is taken to hold text. */
	state: SectionState;
	/** The hash the marker records, or null without one. */
	recorded: string | null;
	body: string;
}

export function readTextSection(content: string): SectionRead | null {
	const at = findSection(content);
	if (!at) return null;
	const inside = content.slice(at.start + START.length, at.end - END.length);
	const marker = TEXT_MARKER.exec(inside);
	if (!marker) return { state: 'text', recorded: null, body: inside.trim() };
	return { state: marker[1] as SectionState, recorded: marker[2], body: inside.slice(marker.index + marker[0].length).trim() };
}

/** Puts `section` in place. One the user has written in is kept below it, as theirs. */
export function replaceTextSection(content: string, section: string): string {
	const old = readTextSection(content);
	const at = findSection(content);
	if (!at || !old?.recorded || old.recorded === hash(old.body)) return replaceSection(content, section);
	return `${content.slice(0, at.start)}${section}\n\n${old.body}${content.slice(at.end)}`;
}

/** The note with a placeholder that says what is true now; a note with its text is left as it is. */
export function withPlaceholder(content: string, note: SyncedNote, server: string): string {
	const { state, body } = placeholder(note, server);
	const old = readTextSection(content);
	if (old && (old.state === 'text' || (old.state === state && old.recorded === hash(body)))) return content;
	return replaceTextSection(content, textSection(body, state));
}

/** A placeholder of a deleted Item's note, which would promise a text that cannot come. */
export function withDeletedNotice(content: string): string {
	const old = readTextSection(content);
	if (!old || old.state === 'text' || old.state === 'deleted') return content;
	return replaceTextSection(content, textSection(DELETED_NOTICE, 'deleted'));
}

/**
 * Whether a Library Note holds nothing of the user's: no property of theirs, nothing outside the section,
 * and the section as the plugin wrote it. `body` is the note below its front matter.
 */
export function nothingOfTheirs(body: string, frontMatter: Record<string, unknown>): boolean {
	if (Object.keys(frontMatter).some((name) => !LIBRARY_PROPERTIES.has(name))) return false;
	if (!ownStatus(frontMatter.status)) return false;
	const at = findSection(body);
	if (!at) return !body.trim();
	const section = readTextSection(body);
	// A section with no marker cannot be checked, so it may hold the user's writing.
	if (!section?.recorded || section.recorded !== hash(section.body)) return false;
	return !(body.slice(0, at.start) + body.slice(at.end)).trim();
}
