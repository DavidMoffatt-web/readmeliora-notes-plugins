// How a Highlight Page reads and changes in a Logseq file graph. Pure: the plugin carries out the
// operations. Property lines are `key:: value`, as Logseq stores them.
import { EMPTY_NOTICE, ID_PROPERTY, REMOVED_NOTICE } from './markdown.ts';
import { record } from './parse.ts';
import { highlightColor, type Renderer } from './templates.ts';
import type { DeletedHighlights, SyncedNote } from './types.ts';

export const HIGHLIGHT_PROPERTY = 'readmeliora-highlight';
export const NOTE_PROPERTY = 'readmeliora-note';
export const HEADER_PROPERTY = 'readmeliora-header';
export const DELETED_PROPERTY = 'readmeliora-deleted';
export const FULL_TEXT_PROPERTY = 'readmeliora-fulltext';

const PROPERTY_LINE = /^([A-Za-z0-9_-]+):: ?(.*)$/;

export interface Block {
	uuid: string;
	content: string;
	children: Block[];
}

/** A block's text apart from its property lines, and those properties. Code fences are left alone. */
export function splitBlock(content: string): { body: string; properties: Map<string, string> } {
	const properties = new Map<string, string>();
	const body: string[] = [];
	let fenced = false;
	for (const line of content.split('\n')) {
		if (/^\s*```/.test(line)) fenced = !fenced;
		const match = fenced ? null : PROPERTY_LINE.exec(line);
		if (match) properties.set(match[1].toLowerCase(), match[2].trim());
		else body.push(line);
	}
	return { body: body.join('\n').trim(), properties };
}

export function joinBlock(body: string, properties: Map<string, string>): string {
	const lines = [...properties].map(([name, value]) => `${name}:: ${value}`);
	return [body, ...lines].filter(Boolean).join('\n');
}

/** Keeps text from turning into blocks or properties of its own when Logseq writes it to the file. */
export function safeText(text: string): string {
	let fenced = false;
	return text
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((line) => {
			if (/^\s*```/.test(line)) fenced = !fenced;
			if (fenced) return line;
			return line.replace(/^(\s*)[-*+](\s|$)/, '$1•$2').replace(/^(\s*[A-Za-z0-9_-]+):(:)/, '$1:\u200b$2');
		})
		.join('\n')
		.trim();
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

export const PAGE_PROPERTIES = [
	ID_PROPERTY,
	// Not `title::`: in a file graph that renames the page.
	'full-title',
	'source',
	'site',
	'type',
	'labels',
	'saved',
	'cover',
	'word-count',
	'readmeliora',
	'readmeliora-removed'
];

export function pageProperties(note: SyncedNote, server: string): Map<string, string> {
	const properties = new Map<string, string>();
	const set = (name: string, value: string | null | undefined) => {
		if (value) properties.set(name, oneLine(value));
	};
	set(ID_PROPERTY, note.key);
	set('full-title', note.title);
	set('source', note.url);
	set('site', note.site);
	set('type', note.type);
	set('labels', note.labels.join(', '));
	set('saved', note.savedAt?.slice(0, 10));
	set('cover', note.picture);
	set('word-count', note.wordCount === null ? null : String(note.wordCount));
	set('readmeliora', note.path ? server + note.path : null);
	set('readmeliora-removed', note.removed ? 'true' : null);
	return properties;
}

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
	const header = [renderer.header(note, server)];
	if (note.removed) header.push(REMOVED_NOTICE);
	if (!note.highlights.length) header.push(EMPTY_NOTICE);
	return {
		header: safeText(header.filter(Boolean).join('\n')),
		highlights: note.highlights.map((highlight) => ({
			id: highlight.id,
			// The template's own lines are trusted; only the Highlight's text can look like a property.
			body: renderer
				.highlight(highlight, note, server, null)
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
		operations.push({ type: 'remove', uuid: (found as Block).uuid });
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
		if (wanted.note) {
			if (!child) {
				operations.push({ type: 'add-child', uuid: block.uuid, content: noteContent(wanted.id, wanted.note), highlightId: wanted.id });
			} else {
				const next = mergeBlock(child.content, wanted.note, new Map([[NOTE_PROPERTY, wanted.id]]), []);
				if (!sameBlock(child.content, next)) {
					operations.push({ type: 'update', uuid: child.uuid, content: next, highlightId: wanted.id });
				}
			}
		} else if (child) {
			operations.push({ type: 'remove', uuid: child.uuid });
		}
	});

	const live = new Set(desired.highlights.map((highlight) => highlight.id));
	for (const [id, block] of byId) {
		if (live.has(id)) continue;
		const { body, properties } = splitBlock(block.content);
		if (properties.get(DELETED_PROPERTY) === 'true') continue;
		// A block with the user's own blocks under it is kept too: removing it would take them along.
		const theirs = block.children.some((c) => splitBlock(c.content).properties.get(NOTE_PROPERTY) !== id);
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
export function updatedProperties(existing: string, properties: Map<string, string>): string | null {
	const next = mergeBlock(existing, splitBlock(existing).body, properties, PAGE_PROPERTIES);
	return sameBlock(existing, next) ? null : next;
}

/** Full text as blocks: one per paragraph, code fences kept whole. */
export function textBlocks(markdown: string): string[] {
	const blocks: string[] = [];
	let current: string[] = [];
	let fenced = false;
	const flush = () => {
		const text = safeText(current.join('\n'));
		if (text) blocks.push(text);
		current = [];
	};
	for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
		if (/^\s*```/.test(line)) fenced = !fenced;
		if (!fenced && !line.trim()) flush();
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
 * The pages holding a property, by its value, from datascript results: rows of `[page]` (the page
 * carries the property) or `[page, block]` (a block on it does).
 */
export function pageIndex(rows: unknown, property: string): Map<string, PageRef> {
	const found = new Map<string, PageRef>();
	if (!Array.isArray(rows)) return found;
	for (const row of rows) {
		if (!Array.isArray(row)) continue;
		const page: unknown = row[0];
		const value = propertyText(row[row.length - 1], property);
		const name = field(page, 'original-name', 'originalName', 'name');
		if (value && typeof name === 'string' && name && !found.has(value)) found.set(value, { name });
	}
	return found;
}

/** The two queries that find every page with a property: on the page itself, or on one of its blocks. */
export function propertyQueries(property: string): string[] {
	const pull = '[:block/name :block/original-name :block/properties :block/properties-text-values]';
	const has = `[(get ?props :${property}) ?value]`;
	return [
		`[:find (pull ?p ${pull}) :where [?p :block/name] [?p :block/properties ?props] ${has}]`,
		`[:find (pull ?p ${pull}) (pull ?b ${pull}) :where [?b :block/properties ?props] ${has} [?b :block/page ?p]]`
	];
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
