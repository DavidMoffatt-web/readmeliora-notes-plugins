// The note properties the plugin owns, in both apps: one table, which the builders, the lists of what the
// plugin may change and the "is it ours?" checks all come from.
import { ID_PROPERTY, TEXT_ID_PROPERTY, noteStatus } from './markdown.ts';
import type { SyncedNote } from './types.ts';

/** The properties on a Highlight Note and a Library Note that link each to the other. */
export const FULL_TEXT_LINK = 'full-text';
export const HIGHLIGHTS_LINK = 'highlights';

export type App = 'obsidian' | 'logseq';
export type NoteKind = 'highlight' | 'library';

/** Undefined is no value. Logseq writes every value as one line of text, a list joined with commas. */
export type PropertyValue = string | string[] | number | boolean | undefined;

export interface Property {
	/** Its name in each app, and its place there: the order properties are first written in. */
	obsidian: [name: string, place: number];
	logseq: [name: string, place: number];
	on: NoteKind | 'both';
	/** Missing for a link between the two notes, which the writer sets once there are both. */
	value?: (note: SyncedNote, server: string) => PropertyValue;
	/**
	 * What a deleted Item's note does with it: `write` the value (leaving it if there is none), `clear` it,
	 * or `keep` what the note says, as the feed knows little of a deleted Item. Logseq still writes a kept
	 * or cleared property when the feed does send a value.
	 */
	whenDeleted: 'write' | 'clear' | 'keep';
	/**
	 * Obsidian leaves what the note says when there is no value, so a property of the user's with the same
	 * name is not deleted. Logseq clears it.
	 */
	leftWhenUnknown?: true;
	/** The note's key, which Logseq escapes and otherwise leaves as it is. */
	isKey?: true;
}

const PROPERTIES: Property[] = [
	{
		obsidian: [ID_PROPERTY, 8],
		logseq: [ID_PROPERTY, 1],
		on: 'highlight',
		value: (note) => note.key,
		whenDeleted: 'write',
		isKey: true
	},
	{
		obsidian: [TEXT_ID_PROPERTY, 13],
		logseq: [TEXT_ID_PROPERTY, 1],
		on: 'library',
		value: (note) => note.key,
		whenDeleted: 'write',
		isKey: true
	},
	// Not `title::` in Logseq: in a file graph that renames the page. Of a deleted Item, only its Highlights
	// still carry the title.
	{
		obsidian: ['title', 1],
		logseq: ['full-title', 2],
		on: 'both',
		value: (note) => (note.removed && !note.highlights.length ? undefined : note.title),
		whenDeleted: 'write'
	},
	{
		obsidian: ['source', 2],
		logseq: ['source', 3],
		on: 'both',
		value: (note) => note.url ?? undefined,
		whenDeleted: 'keep'
	},
	{
		obsidian: ['site', 3],
		logseq: ['site', 4],
		on: 'both',
		value: (note) => note.site ?? undefined,
		whenDeleted: 'keep'
	},
	{
		obsidian: ['type', 10],
		logseq: ['type', 5],
		on: 'both',
		value: (note) => note.type ?? undefined,
		whenDeleted: 'keep',
		leftWhenUnknown: true
	},
	{
		obsidian: ['labels', 5],
		logseq: ['labels', 6],
		on: 'both',
		value: (note) => note.labels,
		whenDeleted: 'keep'
	},
	{
		obsidian: ['saved', 4],
		logseq: ['saved', 7],
		on: 'both',
		value: (note) => note.savedAt?.slice(0, 10) || undefined,
		whenDeleted: 'keep'
	},
	{
		obsidian: ['cover', 11],
		logseq: ['cover', 8],
		on: 'both',
		value: (note) => note.picture || undefined,
		whenDeleted: 'keep',
		leftWhenUnknown: true
	},
	{
		obsidian: ['word-count', 12],
		logseq: ['word-count', 9],
		on: 'both',
		value: (note) => note.wordCount ?? undefined,
		whenDeleted: 'keep',
		leftWhenUnknown: true
	},
	// A deleted Item is nowhere any more, so its link and status go.
	{
		obsidian: ['readmeliora', 6],
		logseq: ['readmeliora', 10],
		on: 'both',
		value: (note, server) => (note.path ? server + note.path : undefined),
		whenDeleted: 'clear'
	},
	{
		obsidian: ['readmeliora-removed', 7],
		logseq: ['readmeliora-removed', 11],
		on: 'highlight',
		value: (note) => note.removed || undefined,
		whenDeleted: 'write'
	},
	// A name people use themselves: it is only changed while it is empty or holds a value of ours.
	{
		obsidian: ['status', 9],
		logseq: ['status', 12],
		on: 'both',
		value: (note) => noteStatus(note) ?? undefined,
		whenDeleted: 'clear',
		leftWhenUnknown: true
	},
	{
		obsidian: [FULL_TEXT_LINK, 14],
		logseq: [FULL_TEXT_LINK, 13],
		on: 'highlight',
		whenDeleted: 'keep'
	},
	{
		obsidian: [HIGHLIGHTS_LINK, 14],
		logseq: [HIGHLIGHTS_LINK, 13],
		on: 'library',
		whenDeleted: 'keep'
	}
];

/** The properties of a kind of note, in the order that app writes them. */
export function propertiesOf(app: App, kind: NoteKind): Property[] {
	return PROPERTIES.filter((property) => property.on === kind || property.on === 'both').sort((a, b) => a[app][1] - b[app][1]);
}

/** Obsidian's front matter for a note. A value of undefined means the property is deleted. */
function frontMatter(note: SyncedNote, server: string, kind: NoteKind): Record<string, unknown> {
	const owned: Record<string, unknown> = {};
	for (const { obsidian, value, whenDeleted, leftWhenUnknown } of propertiesOf('obsidian', kind)) {
		if (!value) continue;
		const [name] = obsidian;
		if (note.removed && whenDeleted !== 'write') {
			if (whenDeleted === 'clear') owned[name] = undefined;
			continue;
		}
		const found = value(note, server);
		if (found === undefined && (leftWhenUnknown || note.removed)) continue;
		owned[name] = found;
	}
	return owned;
}

/** A Highlight Note's properties in Obsidian. Everything else in the front matter is left alone. */
export const frontMatterFor = (note: SyncedNote, server: string): Record<string, unknown> => frontMatter(note, server, 'highlight');

/** A Library Note's, with its own id. */
export const libraryFrontMatter = (note: SyncedNote, server: string): Record<string, unknown> => frontMatter(note, server, 'library');
