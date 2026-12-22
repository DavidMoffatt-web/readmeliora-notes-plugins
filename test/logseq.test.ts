import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	applyPlan,
	changedCount,
	deletePages,
	desiredPage,
	idValue,
	ownsPage,
	pageList,
	pageQuery,
	planFullText,
	resetConfirmed,
	mergeBlock,
	pageIndex,
	pageProperties,
	planPage,
	propertyQueries,
	safeText,
	splitBlock,
	textBlocks,
	updatedProperties,
	type Block,
	type PageEditor
} from '../core/logseq.ts';
import { LOGSEQ_HIGHLIGHT_TEMPLATE, Renderer } from '../core/templates.ts';
import type { DeletedHighlights, SyncedHighlight, SyncedNote } from '../core/types.ts';
import { SERVER, highlight, note } from './fixtures.ts';

/** A page of blocks that behaves like Logseq's Editor for the calls the plugin makes. */
class Page implements PageEditor {
	blocks: Block[] = [];
	private next = 0;

	private make(content: string): Block {
		this.next += 1;
		return { uuid: `u${this.next}`, content, children: [] };
	}

	private find(uuid: string, list: Block[] = this.blocks): { list: Block[]; index: number } | null {
		for (const [index, block] of list.entries()) {
			if (block.uuid === uuid) return { list, index };
			const inside = this.find(uuid, block.children);
			if (inside) return inside;
		}
		return null;
	}

	private at(uuid: string) {
		const found = this.find(uuid);
		assert.ok(found, `no block ${uuid}`);
		return found;
	}

	async append(content: string) {
		const block = this.make(content);
		this.blocks.push(block);
		return block.uuid;
	}

	async insert(uuid: string, content: string, { sibling, before }: { sibling: boolean; before: boolean }) {
		const { list, index } = this.at(uuid);
		const block = this.make(content);
		if (sibling) list.splice(before ? index : index + 1, 0, block);
		else list[index].children.push(block);
		return block.uuid;
	}

	async update(uuid: string, content: string) {
		const { list, index } = this.at(uuid);
		list[index].content = content;
	}

	async remove(uuid: string) {
		const { list, index } = this.at(uuid);
		list.splice(index, 1);
	}

	async sync(n: SyncedNote, deleted: DeletedHighlights = 'remove') {
		const operations = planPage(this.blocks, desiredPage(n, SERVER, new Renderer({}, LOGSEQ_HIGHLIGHT_TEMPLATE)), deleted);
		await applyPlan(operations, this);
		return operations;
	}

	ids() {
		return this.blocks.map((block) => splitBlock(block.content).properties.get('readmeliora-highlight') ?? block.content);
	}
}

const h = (id: string, changes: Partial<SyncedHighlight> = {}) => highlight({ id, excerpt: `Text ${id}`, path: null, ...changes });
const of = (...highlights: SyncedHighlight[]) => note({ highlights });

test('a new page gets one block per highlight, the note under it', async () => {
	const page = new Page();
	const ops = await page.sync(of(h('a', { note: 'mine', color: 'blue' }), h('b'), h('c')));
	assert.deepEqual(page.ids(), ['a', 'b', 'c']);
	assert.equal(page.blocks[0].content, 'readmeliora-highlight:: a\nbackground-color:: blue\n> Text a\n\nHighlight');
	assert.equal(page.blocks[0].children[0].content, 'readmeliora-note:: a\nmine');
	assert.equal(changedCount(ops), 3);
	assert.deepEqual(await page.sync(of(h('a', { note: 'mine', color: 'blue' }), h('b'), h('c'))), []);
});

test('new highlights go in reading order', async () => {
	const page = new Page();
	await page.sync(of(h('b'), h('d')));
	await page.sync(of(h('a'), h('b'), h('c'), h('d'), h('e'), h('f')));
	assert.deepEqual(page.ids(), ['a', 'b', 'c', 'd', 'e', 'f']);
});

test('updates are made in place, keeping id:: and the user’s own blocks', async () => {
	const page = new Page();
	await page.sync(of(h('a', { note: 'one' })));
	const block = page.blocks[0];
	block.content += '\nid:: 1234';
	await page.insert(block.uuid, 'my own child', { sibling: false, before: false });
	await page.append('my own block');
	const ops = await page.sync(of(h('a', { excerpt: 'Changed', note: 'two' })));
	assert.equal(changedCount(ops), 1);
	assert.equal(page.blocks[0].uuid, block.uuid);
	assert.match(block.content, /id:: 1234[\s\S]*> Changed/);
	assert.deepEqual(block.children.map((c) => splitBlock(c.content).body), ['two', 'my own child']);
	assert.equal(page.blocks[1].content, 'my own block');
	await page.sync(of(h('a', { excerpt: 'Changed' })));
	assert.deepEqual(block.children.map((c) => c.content), ['my own child']);
});

test('a deleted highlight is removed, or kept and left alone', async () => {
	const removed = new Page();
	await removed.sync(of(h('a'), h('b', { note: 'n' })));
	await removed.sync(of(h('a')));
	assert.deepEqual(removed.ids(), ['a']);

	const kept = new Page();
	await kept.sync(of(h('a'), h('b')));
	await kept.sync(of(h('a')), 'keep');
	assert.match(kept.blocks[1].content, /readmeliora-deleted:: true/);
	assert.deepEqual(await kept.sync(of(h('a')), 'keep'), []);
	assert.deepEqual(await kept.sync(of(h('a'))), []);
	await kept.sync(of(h('a'), h('b')), 'keep');
	assert.doesNotMatch(kept.blocks[1].content, /deleted/);
});

test('a deleted highlight with the user’s blocks under it is kept', async () => {
	const page = new Page();
	await page.sync(of(h('a')));
	await page.insert(page.blocks[0].uuid, 'mine', { sibling: false, before: false });
	await page.sync(of());
	assert.match(page.blocks.at(-1)?.content ?? '', /readmeliora-deleted:: true/);
	assert.equal(page.blocks.at(-1)?.children[0].content, 'mine');
});

test('the header block holds notices above the highlights, and goes when not needed', async () => {
	const page = new Page();
	await page.sync(of(h('a')));
	await page.sync(note({ removed: true, highlights: [h('a')] }));
	assert.match(page.blocks[0].content, /readmeliora-header:: true[\s\S]*no longer in ReadMeliora/);
	await page.sync(of(h('a')));
	assert.deepEqual(page.ids(), ['a']);
});

test('text cannot become blocks or properties', () => {
	assert.equal(safeText('- a\n  * b\nkey:: v\n```\n- code\n```'), '• a\n  • b\nkey:\u200b: v\n```\n- code\n```');
	const block = desiredPage(of(h('a', { excerpt: 'x', note: 'id:: 1' })), SERVER, new Renderer({ highlight: '{{ note }}' }, '')).highlights[0];
	assert.equal(splitBlock(block.body).properties.size, 0);
});

test('page properties', () => {
	const properties = pageProperties(note({ type: 'book', picture: 'https://x/c.jpg', wordCount: 12, labels: ['A', 'B'] }), SERVER);
	assert.deepEqual(Object.fromEntries(properties), {
		'readmeliora-id': 'item:abc',
		'full-title': 'On slow mornings',
		source: 'https://example.com/slow',
		site: 'example.com',
		type: 'book',
		labels: 'A, B',
		saved: '2026-10-01',
		cover: 'https://x/c.jpg',
		'word-count': '12',
		readmeliora: `${SERVER}/app/library/abc`,
		status: 'inbox'
	});
	const existing = 'readmeliora-id:: item:abc\nfull-title:: Old\nmine:: yes\nfull-text:: [[x]]\ncover:: https://old';
	const next = updatedProperties(existing, pageProperties(note(), SERVER)) ?? '';
	assert.match(next, /full-title:: On slow mornings/);
	assert.match(next, /mine:: yes/);
	assert.match(next, /full-text:: \[\[x\]\]/);
	assert.doesNotMatch(next, /cover/);
	assert.equal(updatedProperties(next, pageProperties(note(), SERVER)), null);
	assert.equal(mergeBlock('a\nid:: 1', 'b', new Map(), []), 'id:: 1\nb');
});

test('pages are found by id whatever their name', () => {
	const rows = [
		[{ 'original-name': 'Renamed', properties: { 'readmeliora-id': 'item:a' } }],
		[{ name: 'other' }, { properties: { readmelioraId: ['x'] }, 'properties-text-values': { 'readmeliora-id': 'page:https://x.y/#[[z]]' } }],
		'junk'
	];
	const found = pageIndex(rows, 'readmeliora-id');
	assert.equal(found.get('item:a')?.name, 'Renamed');
	assert.equal(found.get('page:https://x.y/#[[z]]')?.name, 'other');
	assert.equal(found.size, 2);
	assert.ok(propertyQueries('readmeliora-id').every((query) => query.includes(':readmeliora-id')));
	// A property on any other block must not make a page look like ours.
	assert.match(propertyQueries('readmeliora-id')[1], /\[\?b :block\/pre-block\? true\]/);
	assert.doesNotMatch(pageQuery('readmeliora-id'), /\?b /);
});

test('full text is split into paragraphs, code kept whole', () => {
	assert.deepEqual(textBlocks('# T\n\none\ntwo\n\n```\na\n\nb\n```\n\n- x'), ['# T', 'one\ntwo', '```\na\n\nb\n```', '• x']);
});

const child = (page: Page, uuid: string, content: string) => page.insert(uuid, content, { sibling: false, before: false });

test('a deleted highlight whose note has the user’s blocks under it is kept and marked', async () => {
	const page = new Page();
	await page.sync(of(h('a', { note: 'n' })));
	const note = page.blocks[0].children[0];
	await child(page, note.uuid, 'my grandchild');
	const ops = await page.sync(of());
	assert.ok(ops.every((op) => op.type !== 'remove'));
	const kept = page.blocks.at(-1);
	assert.match(kept?.content ?? '', /readmeliora-deleted:: true/);
	assert.equal(kept?.children[0].children[0].content, 'my grandchild');
	assert.deepEqual(await page.sync(of()), []);
});

test('a cleared note with blocks under it is emptied, not removed', async () => {
	const page = new Page();
	await page.sync(of(h('a', { note: 'n' })));
	const note = page.blocks[0].children[0];
	await child(page, note.uuid, 'my grandchild');
	await page.sync(of(h('a')));
	assert.equal(page.blocks[0].children[0].content, 'readmeliora-note:: a');
	assert.equal(note.children[0].content, 'my grandchild');
	assert.deepEqual(await page.sync(of(h('a'))), []);
	await page.sync(of(h('a', { note: 'back' })));
	assert.equal(splitBlock(note.content).body, 'back');
});

test('a header no longer needed is emptied when blocks are under it', async () => {
	const page = new Page();
	await page.sync(note({ removed: true, highlights: [h('a')] }));
	await child(page, page.blocks[0].uuid, 'mine');
	await page.sync(of(h('a')));
	assert.equal(page.blocks[0].content, 'readmeliora-header:: true');
	assert.equal(page.blocks[0].children[0].content, 'mine');
	assert.deepEqual(await page.sync(of(h('a'))), []);
});

test('synced text and titles cannot make blocks or properties', () => {
	const n = note({ title: 'id:: 9', highlights: [h('a', { excerpt: '- one\nkey:: v' })] });
	const renderer = new Renderer({ header: '{{ title }}', highlight: '{{ text }}\n{{ item.title }}' }, '');
	const desired = desiredPage(n, SERVER, renderer);
	assert.equal(desired.header, 'id:\u200b: 9');
	assert.equal(desired.highlights[0].body, '• one\nkey:\u200b: v\nid:\u200b: 9');
});

test('the id is the key unchanged, with line breaks escaped', () => {
	const key = 'title:Two  spaces\nand a line';
	const stored = pageProperties(note({ key }), SERVER).get('readmeliora-id');
	assert.equal(stored, 'title:Two  spaces\\nand a line');
	assert.equal(stored, idValue(key));
	assert.ok(ownsPage([{ uuid: '1', content: `readmeliora-id:: ${stored}`, children: [] }], 'readmeliora-id', key));
});

test('a page owns an id only in its first block', () => {
	const block = (content: string) => ({ uuid: content, content, children: [] });
	assert.ok(ownsPage([block('readmeliora-id:: item:a')], 'readmeliora-id', 'item:a'));
	assert.ok(!ownsPage([block('mine'), block('readmeliora-id:: item:a')], 'readmeliora-id', 'item:a'));
	assert.ok(!ownsPage([], 'readmeliora-id', 'item:a'));
});

test('reset is confirmed only in the graph it was asked in, and in time', () => {
	assert.ok(resetConfirmed({ graph: 'g', at: 0 }, 'g', 30_000, 30_000));
	assert.ok(!resetConfirmed({ graph: 'g', at: 0 }, 'h', 1, 30_000));
	assert.ok(!resetConfirmed({ graph: 'g', at: 0 }, 'g', 30_001, 30_000));
	assert.ok(!resetConfirmed(null, 'g', 1, 30_000));
});

test('reset leaves pages that lost the id, and stops on a graph switch', async () => {
	const pages = ['one', 'two', 'three'].map((name) => ({ property: 'readmeliora-id', id: name, name }));
	const deleted: string[] = [];
	let graph = 'g';
	const remover = {
		currentGraph: async () => graph,
		blocks: async (name: string) => [{ uuid: name, content: name === 'two' ? 'mine now' : `readmeliora-id:: ${name}`, children: [] }],
		deletePage: async (name: string) => void deleted.push(name)
	};
	assert.equal(await deletePages(pages, 'g', remover), 2);
	assert.deepEqual(deleted, ['one', 'three']);
	deleted.length = 0;
	const switching = { ...remover, deletePage: async (name: string) => ((graph = 'h'), void deleted.push(name)) };
	await assert.rejects(deletePages(pages, 'g', switching), /graph was changed/);
	assert.deepEqual(deleted, ['one']);
});

test('every page with an id is listed, even two with the same one', () => {
	const page = (name: string) => [{ name, properties: { 'readmeliora-id': 'item:a' } }];
	assert.deepEqual(pageList([page('x'), page('y'), page('x')], 'readmeliora-id').map((p) => p.name), ['x', 'y']);
});

test('full text is replaced only when nothing was done to it', () => {
	const paragraphs = ['one', 'two'];
	const first = planFullText([], paragraphs);
	assert.deepEqual([first.remove, first.release], [[], []]);
	const written = (): Block => ({
		uuid: 'p',
		content: first.add ?? '',
		children: paragraphs.map((content) => ({ uuid: content, content, children: [] }))
	});
	assert.deepEqual(planFullText([written()], paragraphs), { remove: [], release: [], add: null });
	const next = planFullText([written()], ['three']);
	assert.deepEqual(next.remove, ['p']);
	assert.ok(next.add);

	const annotated = written();
	annotated.children[0].children.push({ uuid: 'm', content: 'mine', children: [] });
	const added = written();
	added.children.push({ uuid: 'm', content: 'mine', children: [] });
	const referenced = written();
	referenced.children[1].content += '\nid:: 123';
	for (const block of [annotated, added, referenced]) {
		const plan = planFullText([block], ['three']);
		assert.deepEqual(plan.remove, []);
		assert.deepEqual(plan.release, [{ uuid: 'p', content: 'Full text' }]);
		assert.ok(plan.add);
	}
});
