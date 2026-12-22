// File, page and folder names.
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
		// Names end up in links in the daily note or journal, so they hold no inline code or Logseq macro.
		// The zero-width spaces that made the title harmless go first, as they would hide the braces.
		.replaceAll('\u200b', '')
		.replaceAll('`', "'")
		.replace(/\{{2,}/g, '{')
		.replace(/\}{2,}/g, '}')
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

export const HIGHLIGHTS_FOLDER = 'Highlights';
export const LIBRARY_FOLDER = 'Library';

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

