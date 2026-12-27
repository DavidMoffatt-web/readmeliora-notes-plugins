// How a Highlight Page reads and changes in a Logseq file graph. Pure: the plugin carries out the
// operations. Property lines are `key:: value`, as Logseq stores them.
import { EMPTY_NOTICE, REMOVED_NOTICE, TEXT_ID_PROPERTY, ownStatus } from './markdown.ts';
import { record } from './parse.ts';
import { propertiesOf, type NoteKind } from './properties.ts';
import { highlightColor, type Renderer } from './templates.ts';
import type { DeletedHighlights, SyncedNote } from './types.ts';

export const HIGHLIGHT_PROPERTY = 'readmeliora-highlight';
export const NOTE_PROPERTY = 'readmeliora-note';
export const HEADER_PROPERTY = 'readmeliora-header';
export const DELETED_PROPERTY = 'readmeliora-deleted';
export const FULL_TEXT_PROPERTY = 'readmeliora-fulltext';
/** On the block that stands in for the text, holding a hash of what it was written as. */
export const PLACEHOLDER_PROPERTY = 'readmeliora-placeholder';

const PROPERTY_LINE = /^([A-Za-z0-9_-]+):: ?(.*)$/;

// Code fences as Logseq's parser reads them, which is not as Markdown does: any ``` or ~~~ line closes any
// fence, whatever its length or what follows, and a fence nothing closes is none. A task or priority mark
// may only precede one on a block's first line.
/* eslint-disable no-control-regex -- \x1a is space to Logseq */
const OPENER = /^[ \t\f\x1a]*(>[ \t\f\x1a>]*)?(?:#+[ \t\f\x1a]+)?(?:```|~~~)/;
const FIRST_OPENER =
	/^[ \t\f\x1a]*(>[ \t\f\x1a>]*)?(?:(?:#+|TODO|DOING|DONE|NOW|LATER|WAITING|WAIT|CANCELED|CANCELLED|IN-PROGRESS|STARTED|\[#.\])[ \t\f\x1a]+)*(?:```|~~~)/;
const CLOSER = /^[ \t\f\x1a]*(?:```|~~~)/;
const QUOTED_CLOSER = /^[ \t\f\x1a>]*(?:```|~~~)/;
/* eslint-enable no-control-regex -- the end of those */

/** Which lines are code. Not those of a quoted fence, as a line there without `>` is outside the quote. */
function codeLines(lines: string[]): boolean[] {
	// The next line that could close a fence, from each line on; found once, so long text stays quick.
	const next = (closer: RegExp) => {
		const found = new Array<number>(lines.length + 1).fill(-1);
		for (let i = lines.length - 1; i >= 0; i -= 1) found[i] = closer.test(lines[i]) ? i : found[i + 1];
		return found;
	};
	const plain = next(CLOSER);
	const quoted = next(QUOTED_CLOSER);
	const code = lines.map(() => false);
	for (let i = 0; i < lines.length; i += 1) {
		const opener = (i ? OPENER : FIRST_OPENER).exec(lines[i]);
		if (!opener) continue;
		const end = (opener[1] ? quoted : plain)[i + 1];
		if (end < 0) continue;
		if (!opener[1]) code.fill(true, i, end + 1);
		i = end;
	}
	return code;
}

/**
 * A line Logseq reads as a property: any name without spaces, `::` and then space or the end, also behind
 * the marks a block may start with.
 */
/* eslint-disable no-control-regex -- \x1a is space to Logseq */
const PROPERTY =
	/^([ \t\f\x1a]*(?:(?:[-*+]|#+|TODO|DOING|DONE|NOW|LATER|WAITING|WAIT|CANCELED|CANCELLED|IN-PROGRESS|STARTED|\[#.\])[ \t\f\x1a]+)*[^ \t\f\x1a]+?):(?=:(?:[ \t\f\x1a]|$))/;
/** The same partway along a line: Logseq starts again after HTML or maths. */
const LATER_PROPERTY = /((?:>|\$\$|\})[ \t\f\x1a]*[^ \t\f\x1a<>$}]*?):(?=:(?:[ \t\f\x1a]|$))/g;
/* eslint-enable no-control-regex -- the end of those */

export interface Block {
	uuid: string;
	content: string;
	children: Block[];
}

/** A block's text apart from its property lines, and those properties. Code fences are left alone. */
export function splitBlock(content: string): { body: string; properties: Map<string, string> } {
	const properties = new Map<string, string>();
	const body: string[] = [];
	const lines = content.split('\n');
	const code = codeLines(lines);
	for (const [i, line] of lines.entries()) {
		const match = code[i] ? null : PROPERTY_LINE.exec(line);
		if (match) properties.set(match[1].toLowerCase(), match[2].trim());
		else body.push(line);
	}
	return { body: body.join('\n').trim(), properties };
}

/**
 * Properties go first: after a quote or an unclosed code fence, Logseq reads them as part of it.
 */
export function joinBlock(body: string, properties: Map<string, string>): string {
	const lines = [...properties].map(([name, value]) => `${name}:: ${value}`);
	return [...lines, body].filter(Boolean).join('\n');
}

/**
 * Keeps text from turning into blocks or properties of its own when Logseq writes it to the file. What
 * Logseq would read as a property is escaped in code too, so a fence read wrongly cannot let one through.
 */
export function safeText(text: string): string {
	const lines = text.replace(/\r\n?/g, '\n').trim().split('\n');
	const code = codeLines(lines);
	return lines
		.map((line, i) => {
			const escaped = line.replace(PROPERTY, '$1:\u200b').replace(LATER_PROPERTY, '$1:\u200b');
			if (code[i]) return escaped;
			// `key::value` is no property to Logseq, but `splitBlock` would read one.
			return escaped.replace(/^(\s*)[-*+](\s|$)/, '$1•$2').replace(/^(\s*[A-Za-z0-9_-]+):(:)/, '$1:\u200b$2');
		})
		.join('\n');
}

/**
 * The block as it should read now: the new body and properties, keeping properties someone else added
 * (Logseq's own `id::` among them). `managed` names the plugin's properties, dropped when not set.
 */
export function mergeBlock(existing: string, body: string, properties: Map<string, string>, managed: string[]): string {
	const merged = new Map(properties);
	for (const [name, value] of splitBlock(existing).properties) {
		if (!merged.has(name) && !managed.includes(name)) merged.set(name, value);
	}
	return joinBlock(body, merged);
}

export function sameBlock(a: string, b: string): boolean {
	const one = splitBlock(a);
	const two = splitBlock(b);
	const properties = (map: Map<string, string>) => JSON.stringify([...map].sort());
	const body = (value: string) => value.replace(/[ \t]+$/gm, '');
	return body(one.body) === body(two.body) && properties(one.properties) === properties(two.properties);
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/** A note's key as a property holds it: unchanged, but for line breaks, which would end the property. */
export function idValue(key: string): string {
	return key.replace(/\r/g, '\\r').replace(/\n/g, '\\n').trim();
}

/**
 * The keys a stored id may stand for. A key that held a backslash and an `n` of its own reads like one
 * with a line break, so both are given.
 */
export function keysForId(id: string): string[] {
	const key = id.replace(/\\r/g, '\r').replace(/\\n/g, '\n');
	return key === id ? [id] : [key, id];
}

/** The properties a page's own block is kept to. Links are set apart, and `status` may be the user's. */
const managedProperties = (kind: NoteKind) =>
	propertiesOf('logseq', kind)
		.filter((property) => property.value && property.logseq[0] !== 'status')
		.map((property) => property.logseq[0]);

export const PAGE_PROPERTIES = managedProperties('highlight');
export const LIBRARY_PROPERTIES = managedProperties('library');

/** Every property a Library Page can have from the plugin, or Logseq itself on its properties block. */
const OWN_LIBRARY_PROPERTIES = new Set([...propertiesOf('logseq', 'library').map((property) => property.logseq[0]), 'collapsed']);

const CLEARED_WHEN_DELETED = new Set(
	propertiesOf('logseq', 'highlight')
		.filter((property) => property.whenDeleted === 'clear')
		.map((property) => property.logseq[0])
);

function logseqProperties(note: SyncedNote, server: string, kind: NoteKind): Map<string, string> {
	const properties = new Map<string, string>();
	for (const { logseq, value, isKey } of propertiesOf('logseq', kind)) {
		const found = value?.(note, server);
		if (found === undefined) continue;
		const text = Array.isArray(found) ? found.join(', ') : String(found);
		if (isKey) properties.set(logseq[0], idValue(text));
		else if (text) properties.set(logseq[0], oneLine(text));
	}
	return properties;
}

/** A Highlight Page's properties. */
export const pageProperties = (note: SyncedNote, server: string): Map<string, string> => logseqProperties(note, server, 'highlight');

/** A Library Page's, with its own id. */
export const libraryProperties = (note: SyncedNote, server: string): Map<string, string> => logseqProperties(note, server, 'library');

export interface DesiredBlock {
	id: string;
	body: string;
	color: string;
	note: string;
}

export interface DesiredPage {
	header: string;
	highlights: DesiredBlock[];
}

export function desiredPage(note: SyncedNote, server: string, renderer: Renderer): DesiredPage {
	const clean = {
		...note,
		title: safeText(note.title),
		site: note.site === null ? null : safeText(note.site),
		labels: note.labels.map(safeText)
	};
	const header = [renderer.header(clean, server)];
	if (note.removed) header.push(REMOVED_NOTICE);
	if (!note.highlights.length) header.push(EMPTY_NOTICE);
	return {
		header: safeText(header.filter(Boolean).join('\n')),
		highlights: note.highlights.map((highlight) => ({
			id: highlight.id,
			// The template's own lines are trusted; only synced text can look like a block or property.
			body: renderer
				.highlight(
					{ ...highlight, excerpt: safeText(highlight.excerpt), note: safeText(highlight.note), tags: highlight.tags.map(safeText) },
					clean,
					server,
					null
				)
				.split('\n')
				.map((line) => (PROPERTY_LINE.test(line) ? line.replace('::', ':\u200b:') : line))
				.join('\n')
				.trim(),
			color: highlightColor(highlight.color),
			note: safeText(highlight.note)
		}))
	};
}

/** Where a new block goes. */
export type Position = { after: string } | { before: string } | 'end';

export type Operation =
	| { type: 'insert'; position: Position; content: string; note: string | null; highlightId: string | null }
	| { type: 'update'; uuid: string; content: string; highlightId: string | null }
	| { type: 'add-child'; uuid: string; content: string; highlightId: string }
	| { type: 'remove'; uuid: string };

function walk(blocks: Block[], visit: (block: Block) => void): void {
	for (const block of blocks) {
		visit(block);
		walk(block.children, visit);
	}
}

const HIGHLIGHT_MANAGED = [HIGHLIGHT_PROPERTY, DELETED_PROPERTY, 'background-color'];

function highlightProperties(desired: DesiredBlock): Map<string, string> {
	return new Map([
		[HIGHLIGHT_PROPERTY, desired.id],
		['background-color', desired.color]
	]);
}

const noteContent = (id: string, note: string) => joinBlock(note, new Map([[NOTE_PROPERTY, id]]));

/**
 * The operations that bring a page's blocks up to date. Each Highlight keeps one block, found by its
 * property wherever it sits on the page; blocks the plugin did not make are never touched.
 */
export function planPage(blocks: Block[], desired: DesiredPage, deleted: DeletedHighlights): Operation[] {
	const byId = new Map<string, Block>();
	let header: Block | null = null;
	walk(blocks, (block) => {
		const { properties } = splitBlock(block.content);
		const id = properties.get(HIGHLIGHT_PROPERTY);
		if (id && !byId.has(id)) byId.set(id, block);
		if (properties.has(HEADER_PROPERTY)) header ??= block;
	});
	const found: Block | null = header;
	const operations: Operation[] = [];

	const headerContent = joinBlock(desired.header, new Map([[HEADER_PROPERTY, 'true']]));
	if (desired.header) {
		if (!found) {
			const first = byId.values().next().value;
			operations.push({
				type: 'insert',
				position: first ? { before: first.uuid } : 'end',
				content: headerContent,
				note: null,
				highlightId: null
			});
		} else {
			const content = mergeBlock((found as Block).content, desired.header, new Map([[HEADER_PROPERTY, 'true']]), []);
			if (!sameBlock((found as Block).content, content)) {
				operations.push({ type: 'update', uuid: (found as Block).uuid, content, highlightId: null });
			}
		}
	} else if (found) {
		const { uuid, content, children } = found as Block;
		if (!children.length) operations.push({ type: 'remove', uuid });
		else {
			// Removing it would take the blocks under it along, so it is only emptied.
			const empty = mergeBlock(content, '', new Map([[HEADER_PROPERTY, 'true']]), []);
			if (!sameBlock(content, empty)) operations.push({ type: 'update', uuid, content: empty, highlightId: null });
		}
	}

	// Inserted after the Highlight before it in reading order, or before the next one already there.
	let previous: Position | null = null;
	desired.highlights.forEach((wanted, index) => {
		const block = byId.get(wanted.id);
		if (!block) {
			const next = desired.highlights.slice(index + 1).find((later) => byId.has(later.id));
			const position: Position = previous ?? (next ? { before: byId.get(next.id)?.uuid ?? '' } : 'end');
			operations.push({
				type: 'insert',
				position,
				content: joinBlock(wanted.body, highlightProperties(wanted)),
				note: wanted.note ? noteContent(wanted.id, wanted.note) : null,
				highlightId: wanted.id
			});
			// The block's uuid is only known once inserted, so the next one is placed after this id.
			previous = { after: `new:${wanted.id}` };
			return;
		}
		previous = { after: block.uuid };
		const content = mergeBlock(block.content, wanted.body, highlightProperties(wanted), HIGHLIGHT_MANAGED);
		if (!sameBlock(block.content, content)) {
			operations.push({ type: 'update', uuid: block.uuid, content, highlightId: wanted.id });
		}
		const child = block.children.find((c) => splitBlock(c.content).properties.get(NOTE_PROPERTY) === wanted.id);
		if (child && !wanted.note) {
			if (!child.children.length) operations.push({ type: 'remove', uuid: child.uuid });
			else {
				const empty = mergeBlock(child.content, '', new Map([[NOTE_PROPERTY, wanted.id]]), []);
				if (!sameBlock(child.content, empty)) {
					operations.push({ type: 'update', uuid: child.uuid, content: empty, highlightId: wanted.id });
				}
			}
		} else if (wanted.note) {
			if (!child) {
				operations.push({ type: 'add-child', uuid: block.uuid, content: noteContent(wanted.id, wanted.note), highlightId: wanted.id });
			} else {
				const next = mergeBlock(child.content, wanted.note, new Map([[NOTE_PROPERTY, wanted.id]]), []);
				if (!sameBlock(child.content, next)) {
					operations.push({ type: 'update', uuid: child.uuid, content: next, highlightId: wanted.id });
				}
			}
		}
	});

	const live = new Set(desired.highlights.map((highlight) => highlight.id));
	for (const [id, block] of byId) {
		if (live.has(id)) continue;
		const { body, properties } = splitBlock(block.content);
		if (properties.get(DELETED_PROPERTY) === 'true') continue;
		// Removing a block takes everything under it, so one holding anything of the user's is kept. The
		// plugin's own is only its note block, with nothing under that.
		const theirs = block.children.some(
			(c) => splitBlock(c.content).properties.get(NOTE_PROPERTY) !== id || c.children.length > 0
		);
		if (deleted === 'keep' || theirs) {
			properties.set(DELETED_PROPERTY, 'true');
			operations.push({ type: 'update', uuid: block.uuid, content: joinBlock(body, properties), highlightId: null });
		} else {
			operations.push({ type: 'remove', uuid: block.uuid });
		}
	}
	return operations;
}

/** How many Highlights the operations add or change. */
export function changedCount(operations: Operation[]): number {
	return new Set(operations.flatMap((op) => (op.type === 'remove' || !op.highlightId ? [] : [op.highlightId]))).size;
}

/** The page's properties block with the plugin's values, or null when it already says so. */
export function updatedProperties(existing: string, properties: Map<string, string>, managed = PAGE_PROPERTIES): string | null {
	const wanted = new Map(properties);
	// The feed knows little of a deleted Item, so what the page already says about it stays.
	const removed = wanted.has('readmeliora-removed');
	let owned = removed ? managed.filter((name) => wanted.has(name) || CLEARED_WHEN_DELETED.has(name)) : managed;
	// `status` is a name people use themselves, so theirs is left as it is. As with Obsidian, one already
	// there only goes when the Item was deleted.
	if (!ownStatus(splitBlock(existing).properties.get('status'))) wanted.delete('status');
	else if (wanted.has('status') || removed) owned = [...owned, 'status'];
	const next = mergeBlock(existing, splitBlock(existing).body, wanted, owned);
	return sameBlock(existing, next) ? null : next;
}

/** Full text as blocks: one per paragraph, code fences kept whole. */
export function textBlocks(markdown: string): string[] {
	const blocks: string[] = [];
	let current: string[] = [];
	const flush = () => {
		const text = safeText(current.join('\n'));
		if (text) blocks.push(text);
		current = [];
	};
	const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
	const code = codeLines(lines);
	for (const [i, line] of lines.entries()) {
		if (!code[i] && !line.trim()) flush();
		else current.push(line);
	}
	flush();
	return blocks;
}

export interface PageRef {
	/** The page's name as written. */
	name: string;
}

const field = (value: unknown, ...names: string[]): unknown => {
	const object = record(value);
	return names.map((name) => object[name]).find((found) => found !== undefined);
};

/** A property's text as written; Logseq may have turned the parsed value into a list of links. */
function propertyText(block: unknown, name: string): string | null {
	for (const source of [field(block, 'properties-text-values', 'propertiesTextValues'), field(block, 'properties')]) {
		const camel = name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
		const value = field(source, name, camel);
		if (typeof value === 'string' && value) return value;
	}
	return null;
}

/**
 * Every page holding a property, from datascript results: rows of `[page]` (the page carries the
 * property) or `[page, block]` (its properties block does).
 */
export function pageList(rows: unknown, property: string): (PageRef & { id: string })[] {
	const found = new Map<string, PageRef & { id: string }>();
	if (!Array.isArray(rows)) return [];
	for (const row of rows) {
		if (!Array.isArray(row)) continue;
		const page: unknown = row[0];
		const id = propertyText(row[row.length - 1], property)?.trim();
		const name = field(page, 'original-name', 'originalName', 'name');
		if (id && typeof name === 'string' && name && !found.has(name)) found.set(name, { id, name });
	}
	return [...found.values()];
}

/** The page for each value of a property, the first one when there are several. */
export function pageIndex(rows: unknown, property: string): Map<string, PageRef> {
	const index = new Map<string, PageRef>();
	for (const { id, name } of pageList(rows, property)) if (!index.has(id)) index.set(id, { name });
	return index;
}

const PULL = '[:block/name :block/original-name :block/properties :block/properties-text-values]';
const has = (property: string) => `[(get ?props :${property}) ?value]`;

/** The pages that carry a property themselves. */
export function pageQuery(property: string): string {
	return `[:find (pull ?p ${PULL}) :where [?p :block/name] [?p :block/properties ?props] ${has(property)}]`;
}

/**
 * The queries that find a page by its own property: on the page, or on its properties block, which
 * may be all a page just written has. A property on any other block says nothing about the page.
 */
export function propertyQueries(property: string): string[] {
	return [
		pageQuery(property),
		`[:find (pull ?p ${PULL}) (pull ?b ${PULL}) :where [?b :block/pre-block? true] [?b :block/properties ?props] ${has(property)} [?b :block/page ?p]]`
	];
}

/** The page's properties block, its first, when it carries this property. */
export function propertiesBlock(blocks: Block[], property: string): Block | null {
	const first = blocks[0];
	return first && splitBlock(first.content).properties.has(property) ? first : null;
}

/** Whether a page's own properties carry this note's id. */
export function ownsPage(blocks: Block[], property: string, key: string): boolean {
	const block = propertiesBlock(blocks, property);
	return !!block && splitBlock(block.content).properties.get(property) === idValue(key);
}

/** A first "Reset", waiting for the second that confirms it. */
export interface ResetAsked {
	graph: string;
	at: number;
}

export function resetConfirmed(asked: ResetAsked | null, graph: string, now: number, within: number): boolean {
	return asked !== null && asked.graph === graph && now - asked.at <= within;
}

export interface ResetPage {
	property: string;
	id: string;
	name: string;
}

export interface Remover {
	currentGraph(): Promise<string | null>;
	blocks(name: string): Promise<Block[]>;
	deletePage(name: string): Promise<void>;
}

/**
 * Deletes the pages, stopping if the graph is no longer the one asked about, and leaving any page whose
 * own properties no longer carry the id. How many were deleted.
 */
export async function deletePages(pages: ResetPage[], graph: string, remover: Remover): Promise<number> {
	const checkGraph = async () => {
		if ((await remover.currentGraph()) !== graph) throw new Error('The graph was changed.');
	};
	let deleted = 0;
	for (const page of pages) {
		await checkGraph();
		if (!ownsPage(await remover.blocks(page.name), page.property, page.id)) continue;
		await checkGraph();
		await remover.deletePage(page.name);
		deleted += 1;
	}
	return deleted;
}

/** FNV-1a over the paragraphs, ignoring the spacing Logseq may change. */
function textHash(paragraphs: string[]): string {
	const value = JSON.stringify(paragraphs.map((text) => splitBlock(text).body.split('\n').map((line) => line.trim())));
	let hash = 0x811c9dc5;
	for (let i = 0; i < value.length; i += 1) hash = Math.imul(hash ^ value.charCodeAt(i), 0x01000193);
	return (hash >>> 0).toString(16).padStart(8, '0');
}

export interface FullTextPlan {
	/** Old copies nothing was done to, safe to remove. */
	remove: string[];
	/** Old copies the user has added to, which become their own. */
	release: { uuid: string; content: string }[];
	/** The new text's parent block, or null when the page already has this text or there is none. */
	add: string | null;
}

/** Whether a full text's parent and paragraphs have nothing added to them, whatever the paragraphs say. */
function plainText(block: Block): boolean {
	const { body, properties } = splitBlock(block.content);
	return (
		body === 'Full text' &&
		[...properties.keys()].every((name) => name === FULL_TEXT_PROPERTY || name === 'collapsed') &&
		block.children.every(
			(c) => !c.children.length && [...splitBlock(c.content).properties.keys()].every((name) => name === 'collapsed')
		)
	);
}

const recordedHash = (block: Block) => splitBlock(block.content).properties.get(FULL_TEXT_PROPERTY);
const childHash = (block: Block) => textHash(block.children.map((c) => c.content));

/** Whether a full text's parent holds nothing of the user's: it is as written, or was never filled. */
function untouchedText(block: Block): boolean {
	return plainText(block) && (!block.children.length || childHash(block) === recordedHash(block));
}

/**
 * Whether a write of this text stopped partway: the parent records it, and only its first paragraphs, or
 * none, are under it.
 */
function partText(block: Block, paragraphs: string[]): boolean {
	const count = block.children.length;
	return (
		count < paragraphs.length &&
		plainText(block) &&
		recordedHash(block) === textHash(paragraphs) &&
		childHash(block) === textHash(paragraphs.slice(0, count))
	);
}

function untouchedPlaceholder(block: Block): boolean {
	const { properties } = splitBlock(block.content);
	return (
		!block.children.length &&
		[...properties.keys()].every((name) => name === PLACEHOLDER_PROPERTY || name === 'collapsed') &&
		textHash([block.content]) === properties.get(PLACEHOLDER_PROPERTY)
	);
}

/**
 * How the block standing in for the text changes: `body` is what it should say, or null once the text is
 * there. One the user has added to becomes theirs.
 */
export function planPlaceholder(blocks: Block[], body: string | null): FullTextPlan {
	const plan: FullTextPlan = { remove: [], release: [], add: null };
	const hash = body === null ? null : textHash([body]);
	let there = false;
	for (const block of blocks) {
		const parts = splitBlock(block.content);
		const recorded = parts.properties.get(PLACEHOLDER_PROPERTY);
		if (recorded === undefined) continue;
		if (!there && recorded === hash) there = true;
		else if (untouchedPlaceholder(block)) plan.remove.push(block.uuid);
		else {
			parts.properties.delete(PLACEHOLDER_PROPERTY);
			plan.release.push({ uuid: block.uuid, content: joinBlock(parts.body, parts.properties) });
		}
	}
	if (body !== null && hash !== null && !there) plan.add = joinBlock(body, new Map([[PLACEHOLDER_PROPERTY, hash]]));
	return plan;
}

/** Whether a full text is on the page. A parent with nothing under it was never filled. */
export const hasFullText = (blocks: Block[]): boolean =>
	blocks.some((block) => block.children.length > 0 && recordedHash(block) !== undefined);

/**
 * Whether a page holds nothing of the user's that would make it taken: no blocks, or only empty ones. A
 * page made just before writing its properties failed is left like this.
 */
export const isBlankPage = (blocks: Block[]): boolean =>
	blocks.every((block) => !block.content.trim() && !block.children.length);

/**
 * Whether a Library Page holds nothing of the user's: its properties are the plugin's, and every other
 * block is empty or as the plugin wrote it.
 */
export function pageIsUntouched(blocks: Block[]): boolean {
	const [first, ...rest] = blocks;
	if (!first || first.children.length) return false;
	const { body, properties } = splitBlock(first.content);
	if (body || !properties.has(TEXT_ID_PROPERTY) || !ownStatus(properties.get('status'))) return false;
	if ([...properties.keys()].some((name) => !OWN_LIBRARY_PROPERTIES.has(name))) return false;
	return rest.every((block) => isBlankPage([block]) || untouchedText(block) || untouchedPlaceholder(block));
}

/** How a full text page's blocks change. The parent's property records what was written under it. */
export function planFullText(blocks: Block[], paragraphs: string[]): FullTextPlan {
	const plan: FullTextPlan = { remove: [], release: [], add: null };
	const hash = textHash(paragraphs);
	const old = blocks.filter((block) => recordedHash(block) !== undefined);
	// Changed or added to by the user, it still counts as this text.
	const there = (block: Block) => block.children.length > 0 && recordedHash(block) === hash && !partText(block, paragraphs);
	if (paragraphs.length && old.some(there)) return plan;
	for (const block of old) {
		const { body, properties } = splitBlock(block.content);
		if (untouchedText(block) || partText(block, paragraphs)) plan.remove.push(block.uuid);
		else {
			properties.delete(FULL_TEXT_PROPERTY);
			plan.release.push({ uuid: block.uuid, content: joinBlock(body, properties) });
		}
	}
	if (paragraphs.length) plan.add = joinBlock('Full text', new Map([[FULL_TEXT_PROPERTY, hash]]));
	return plan;
}

/** The few things applying a plan needs from the graph, for one page. */
export interface PageEditor {
	/** Adds a block at the end of the page; its uuid. */
	append(content: string): Promise<string>;
	/** Adds a block beside another (`sibling`) or under it; its uuid. */
	insert(uuid: string, content: string, at: { sibling: boolean; before: boolean }): Promise<string>;
	update(uuid: string, content: string): Promise<void>;
	remove(uuid: string): Promise<void>;
}

export async function applyPlan(operations: Operation[], editor: PageEditor): Promise<void> {
	const inserted = new Map<string, string>();
	for (const operation of operations) {
		if (operation.type === 'update') await editor.update(operation.uuid, operation.content);
		else if (operation.type === 'remove') await editor.remove(operation.uuid);
		else if (operation.type === 'add-child') await editor.insert(operation.uuid, operation.content, { sibling: false, before: false });
		else {
			const { position, content, note, highlightId } = operation;
			let target: string | undefined;
			if (position !== 'end') {
				target = 'after' in position ? position.after : position.before;
				if (target.startsWith('new:')) target = inserted.get(target.slice(4));
			}
			const uuid = target
				? await editor.insert(target, content, { sibling: true, before: position !== 'end' && 'before' in position })
				: await editor.append(content);
			if (highlightId) inserted.set(highlightId, uuid);
			if (note) await editor.insert(uuid, note, { sibling: false, before: false });
		}
	}
}
