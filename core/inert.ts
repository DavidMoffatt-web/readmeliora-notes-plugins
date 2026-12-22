// Text from web pages must never run as code in the notes app: not Dataview, Templater, Logseq macros or
// queries, or any plugin's code block. It is applied to every value the server sends, also inside code, as
// text can be written to fool a guess at where code starts and ends. The user's templates are trusted.
import type { App } from './properties.ts';
import type { NoteWriter } from './sync.ts';
import type { SyncedNote } from './types.ts';

/** A zero-width space breaks a construct and leaves the text reading as before. */
const ZWSP = '\u200b';

/** Code languages a block may keep. A list of what is allowed, as any plugin can run a name of its own. */
const LANGUAGES = new Set(
	(
		'bash c c# c++ console cpp cs csharp css dart diff dockerfile elixir go golang graphql haskell html ini java ' +
		'javascript js json jsx kotlin less lua makefile markdown md nginx objective-c perl php plaintext powershell ' +
		'py python r ruby rust sass scala scss sh shell sql swift text toml ts tsx txt typescript xml yaml yml zsh'
	).split(' ')
);

/**
 * What may stand before a code fence on its line: space, quotes, list and task marks, footnote
 * labels and headings. Taken one at a time, so there is nothing to backtrack over. \x1a is space to Logseq.
 */
const PREFIX =
	/[^\S\r\n]+|[\x1a>]+|(?:[-*+]|\d+[.)])(?=\s)|\[\^[^\]\r\n]*\]:|\[#?[^\]\r\n]\]|#+(?=\s)|TODO|DOING|DONE|NOW|LATER|WAITING|WAIT|CANCELED|CANCELLED|IN-PROGRESS|STARTED/y;

function prefixLength(line: string): number {
	let length = 0;
	PREFIX.lastIndex = 0;
	while (PREFIX.test(line)) length = PREFIX.lastIndex;
	return length;
}

/** What counts at the start or end of a line: code fences, and in Logseq drawers. */
function inertLine(app: App, line: string): string {
	const at = prefixLength(line);
	const start = line.slice(0, at);
	const rest = line.slice(at);
	const run = /^(?:`{3,}|~{3,})/.exec(rest)?.[0];
	if (run) {
		const info = rest.slice(run.length);
		const [kept = '', word = ''] = /^\s*(\S*)/.exec(info) ?? [];
		const allowed = LANGUAGES.has(word.toLowerCase());
		// A backtick later on the line makes it inline code in Markdown, but still a fence in Logseq.
		if (run.startsWith('`') && info.includes('`')) return app === 'obsidian' || allowed ? line : start + ZWSP + rest;
		return start + run + (allowed ? kept : '');
	}
	if (app === 'obsidian') return line;
	// A drawer, such as `:PROPERTIES:`. Logseq takes a zero-width space inside the colons as part of the name.
	return line.replace(/(?<!\u200b):[^\s:]+:(?=[\s\x1a]*$)/, `${ZWSP}$&`);
}

/** `text` with nothing in it that the app would run. The same when applied twice. */
export function inertText(app: App, text: string): string {
	const lines = text
		.split(/(\r\n|\r|\n)/)
		// The line ends are kept, at the odd places.
		.map((part, i) => (i % 2 ? part : inertLine(app, part)))
		.join('');
	const safe = lines
		// Templater runs this anywhere in a file.
		.replace(/<(?=%)/g, `<${ZWSP}`)
		// Raw HTML code can hold an inline query, or a language class.
		.replace(/<(?=(?:code|pre)(?![a-z0-9-]))/gi, `<${ZWSP}`)
		// Dataview's inline queries: it trims a code span and then looks for the prefix.
		.replace(/`[\s>]*(?=\$?=)/g, `$&${ZWSP}`);
	if (app === 'obsidian') return safe;
	return (
		safe
			// Logseq's macros, `#+` blocks and hiccup.
			.replace(/\{(?=\{)/g, `{${ZWSP}`)
			.replace(/#(?=\+)/g, `#${ZWSP}`)
			.replace(/\[(?=:)/g, `[${ZWSP}`)
			// Logseq also starts a block partway along a line, after HTML or maths, so a fence anywhere counts.
			.replace(/(?<![`~\u200b])(?:`{3,}|~{3,})(?=[^\S\r\n]*(\S{1,40}))/g, (run: string, word: string) =>
				LANGUAGES.has(word.toLowerCase()) ? run : ZWSP + run
			)
	);
}

/** An address is percent-encoded instead, as a zero-width space would break the link. */
function inertAddress(app: App, url: string): string {
	const unsafe = app === 'logseq' ? /[<{}`\r\n]|\[(?=:)/g : /[<{}`\r\n]/g;
	return inertText(app, url.replace(unsafe, (character) => encodeURIComponent(character)));
}

export function inertNote(app: App, note: SyncedNote): SyncedNote {
	const inert = (value: string) => inertText(app, value);
	return {
		...note,
		key: inert(note.key),
		title: inert(note.title),
		url: note.url === null ? null : inertAddress(app, note.url),
		site: note.site === null ? null : inert(note.site),
		picture: note.picture === null ? null : inertAddress(app, note.picture),
		labels: note.labels.map(inert),
		highlights: note.highlights.map((highlight) => ({
			...highlight,
			excerpt: inert(highlight.excerpt),
			note: inert(highlight.note),
			tags: highlight.tags.map(inert)
		}))
	};
}

/**
 * The writer every note goes through. Keys hold web text too (`title:…`, `page:…`) and are written as a
 * property, so notes are stored and found by the inert key, while the sync keeps the server's own.
 */
export function inertWriter(app: App, writer: NoteWriter): NoteWriter {
	const inert = (value: string) => inertText(app, value);
	return {
		exists: (key) => writer.exists(inert(key)),
		write: (note) => writer.write(inertNote(app, note)),
		hasLibrary: (key) => writer.hasLibrary(inert(key)),
		writeLibrary: (note) => writer.writeLibrary(inertNote(app, note)),
		removeLibrary: (key) => writer.removeLibrary(inert(key)),
		writeText: (key, text) =>
			writer.writeText(inert(key), {
				...text,
				title: inert(text.title),
				url: text.url === null ? null : inertAddress(app, text.url),
				markdown: inert(text.markdown)
			}),
		hasText: (key) => writer.hasText(inert(key)),
		// A stored key may be the inert one, and the server only knows its own.
		keysFor: (id) => {
			const found = writer.keysFor?.(id) ?? [id];
			return [...new Set([...found, ...found.map((key) => key.replaceAll(ZWSP, ''))])];
		}
	};
}
