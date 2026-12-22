// Both plugins' writers driven by the sync, over in-memory notes apps.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { App } from 'obsidian';
import type { Client } from '../core/client.ts';
import { TEXT_WAITING, textPathFor } from '../core/library.ts';
import { runSync, type NoteWriter, type Progress, type SyncOptions } from '../core/sync.ts';
import type { SyncedNote } from '../core/types.ts';
import { readSettings, type ReadMelioraSettings } from '../obsidian/settings.ts';
import type { Settings } from '../logseq/src/settings.ts';
import { highlight, note } from './fixtures.ts';
import { fakeGraph } from './fakes/logseq.ts';

registerHooks({
	resolve(specifier, context, next) {
		if (specifier === 'obsidian') return { url: new URL('./fakes/obsidian.ts', import.meta.url).href, shortCircuit: true };
		if (specifier === '@logseq/libs') return { url: 'data:text/javascript,', shortCircuit: true };
		return next(specifier, context);
	}
});
const { VaultWriter } = await import('../obsidian/vault-sync.ts');
const { GraphWriter } = await import('../logseq/src/graph-writer.ts');
const { fakeVault } = await import('./fakes/obsidian.ts');

const article = (changes: Partial<SyncedNote> = {}) =>
	note({ key: 'item:a', textPath: textPathFor('item:a'), textVersion: 'v1', ...changes });
const plain = (changes: Partial<SyncedNote> = {}) => article({ highlights: [], ...changes });
const gone = (highlights = 0) =>
	article({ removed: true, title: 'Untitled', url: null, site: null, savedAt: null, status: null, read: null, labels: [], path: null, textPath: null, textVersion: null, highlights: highlights ? [highlight()] : [] });

/** A server whose feed is whatever was last put in `feed`. */
function server() {
	const state = { feed: [] as SyncedNote[], text: 'First text.', fetched: 0, offline: false };
	const client = {
		highlights: async () => ({ full: false, hasMore: false, cursor: 'c', notes: state.feed }),
		note: async (key: string) => state.feed.find((n) => n.key === key) ?? null,
		itemText: async () => {
			if (state.offline) {
				const { ApiError } = await import('../core/client.ts');
				throw new ApiError('offline', 0);
			}
			state.fetched += 1;
			return { text: { id: 'a', title: 't', url: null, markdown: state.text, updatedAt: null, truncated: false }, etag: '' };
		}
	} as unknown as Client;
	return { state, client };
}

function syncer(writer: () => NoteWriter | Promise<NoteWriter>, client: Client) {
	let progress: Progress = { cursor: '', pendingText: [], texts: [], failed: [], scope: '' };
	return async (changes: Partial<SyncOptions> = {}) =>
		runSync({
			client,
			writer: await writer(),
			filter: { labels: [], onlyWithNotes: false },
			...progress,
			highlights: true,
			fullText: false,
			allItems: true,
			save: async (next) => void (progress = next),
			...changes
		});
}

function obsidian(changes: Partial<ReadMelioraSettings> = {}) {
	const vault = fakeVault();
	const { state, client } = server();
	const settings = { ...readSettings(null), ...changes };
	const sync = syncer(() => new VaultWriter(vault.app as unknown as App, client, settings, () => {}), client);
	const library = 'ReadMeliora/Library/On slow mornings.md';
	const highlightNote = 'ReadMeliora/Highlights/On slow mornings.md';
	const content = (path = library) => vault.file(path)?.content ?? '';
	const edit = (change: (content: string) => string, path = library) => {
		const file = vault.file(path);
		assert.ok(file);
		file.content = change(file.content);
	};
	return { vault, state, sync, settings, library, highlightNote, content, edit };
}

test('Obsidian: a Library Note waits for its text, is then filled, and both notes link to each other', async () => {
	const o = obsidian();
	o.state.feed = [article()];
	o.state.offline = true;
	const first = await o.sync();
	assert.deepEqual([first.created, first.waiting], [2, 1]);
	assert.ok(o.content().includes(TEXT_WAITING));
	assert.equal(o.vault.properties(o.library)['readmeliora-text-id'], 'item:a');
	assert.equal(o.vault.properties(o.library).status, 'inbox');
	assert.equal(o.vault.properties(o.library).highlights, '[[ReadMeliora/Highlights/On slow mornings]]');
	assert.equal(o.vault.properties(o.highlightNote)['full-text'], '[[ReadMeliora/Library/On slow mornings]]');
	o.state.offline = false;
	o.state.feed = [];
	assert.equal((await o.sync()).waiting, 0);
	assert.match(o.content(), /First text\./);
	assert.ok(!o.content().includes(TEXT_WAITING));
});

test('Obsidian: properties change without fetching, the text only when its version does', async () => {
	const o = obsidian();
	o.state.feed = [article()];
	await o.sync();
	o.edit((content) => `${content}\nMy own line.\n`);
	o.state.feed = [article({ read: true })];
	await o.sync();
	assert.equal(o.state.fetched, 1);
	assert.equal(o.vault.properties(o.library).status, 'library');
	o.state.text = 'Second text.';
	o.state.feed = [article({ textVersion: 'v2' })];
	await o.sync();
	assert.equal(o.state.fetched, 2);
	assert.match(o.content(), /Second text\.[\s\S]*My own line\./);
	assert.doesNotMatch(o.content(), /First text/);
});

test('Obsidian: writing inside the text is kept when a newer text arrives', async () => {
	const o = obsidian();
	o.state.feed = [article()];
	await o.sync();
	o.edit((content) => content.replace('First text.', 'First ==text==.'));
	o.state.text = 'Second text.';
	o.state.feed = [article({ textVersion: 'v2' })];
	await o.sync();
	assert.match(o.content(), /Second text\.[\s\S]*readmeliora:end %%[\s\S]*First ==text==\./);
});

test('Obsidian: an Item with no text gets a link, and no Highlight Note without highlights', async () => {
	const o = obsidian();
	o.state.feed = [plain({ textPath: null, textVersion: null })];
	const result = await o.sync();
	assert.deepEqual([result.created, result.waiting, result.links, o.state.fetched], [1, 0, [], 0]);
	assert.match(o.content(), /\[Open in ReadMeliora\]\(https:\/\/readmeliora\.com\/app\/library\/abc\)/);
	assert.equal(o.vault.file(o.highlightNote), null);
});

test('Obsidian: a deleted Item’s Library Note is trashed when nothing in it is the user’s', async () => {
	const o = obsidian();
	o.state.feed = [article()];
	await o.sync();
	o.state.feed = [gone(1)];
	await o.sync();
	assert.equal(o.vault.file(o.library), null);
	assert.equal(o.vault.trashed.length, 1);
	assert.equal(o.vault.properties(o.highlightNote)['full-text'], undefined);
	assert.ok(o.vault.file(o.highlightNote));

	const waiting = obsidian();
	waiting.state.offline = true;
	waiting.state.feed = [plain()];
	await waiting.sync();
	waiting.state.feed = [gone()];
	const result = await waiting.sync();
	assert.deepEqual([waiting.vault.trashed.length, result.waiting], [1, 0]);
});

test('Obsidian: a Library Note the user wrote in stays, unlinked and marked deleted', async () => {
	const changes: [string, (content: string) => string][] = [
		['a line below', (content) => `${content}\nmine\n`],
		['inside the text', (content) => content.replace('First text.', 'First text. mine')],
		['a property', (content) => content.replace('---\n', '---\nrating: 5\n')],
		['their own status', (content) => content.replace('status: "inbox"', 'status: "to quote"')],
		['inside the placeholder', (content) => content.replace(TEXT_WAITING, `${TEXT_WAITING} mine`)]
	];
	for (const [what, change] of changes) {
		const o = obsidian();
		o.state.offline = what === 'inside the placeholder';
		o.state.feed = [plain()];
		await o.sync();
		o.edit(change);
		o.state.feed = [gone()];
		await o.sync();
		assert.equal(o.vault.trashed.length, 0, what);
		const properties = o.vault.properties(o.library);
		assert.equal(properties['readmeliora-text-id'], undefined, what);
		assert.equal(properties.status, what === 'their own status' ? 'to quote' : 'deleted', what);
		assert.equal(properties.title, 'On slow mornings', what);
		if (what !== 'their own status' && what !== 'a property') assert.match(o.content(), /mine/, what);
	}
});

test('Obsidian: with keep, the Library Note stays and is marked deleted', async () => {
	const o = obsidian({ deletedHighlights: 'keep' });
	o.state.offline = true;
	o.state.feed = [plain()];
	await o.sync();
	o.state.feed = [gone()];
	await o.sync();
	assert.equal(o.vault.properties(o.library).status, 'deleted');
	assert.equal(o.vault.properties(o.library)['readmeliora-text-id'], 'item:a');
	assert.match(o.content(), /Deleted in ReadMeliora/);
	assert.equal((await o.sync()).updated, 0);
});

test('Obsidian: highlights off leaves Highlight Notes alone, and labels apply to both', async () => {
	const o = obsidian();
	o.state.feed = [article()];
	await o.sync();
	const before = o.content(o.highlightNote);
	o.state.feed = [article({ read: true, highlights: [highlight({ excerpt: 'Changed' })] })];
	await o.sync({ highlights: false });
	assert.equal(o.content(o.highlightNote), before);

	const filtered = obsidian();
	filtered.state.feed = [article()];
	await filtered.sync({ filter: { labels: ['Work'], onlyWithNotes: false } });
	assert.deepEqual(filtered.vault.files(), []);
	await filtered.sync({ filter: { labels: [], onlyWithNotes: true }, allItems: false, fullText: true, scope: '' });
	assert.ok(filtered.vault.file(filtered.library));
	assert.equal(filtered.vault.file(filtered.highlightNote), null);
});

test('Obsidian: same titles are numbered, and a moved note is found by its id', async () => {
	const o = obsidian();
	o.state.feed = [plain(), plain({ key: 'item:b', itemId: 'b' })];
	await o.sync();
	assert.ok(o.vault.file('ReadMeliora/Library/On slow mornings 2.md'));
	assert.equal((await o.sync()).created, 0);
});

test('Obsidian: highlights off lists a highlighted article’s Library Note, never another Item’s', async () => {
	const o = obsidian();
	o.state.feed = [article(), plain({ key: 'item:b', itemId: 'b' })];
	const result = await o.sync({ highlights: false });
	assert.deepEqual(result.links, ['ReadMeliora/Library/On slow mornings']);
});

function logseqApp(changes: Partial<Settings> = {}) {
	const graph = fakeGraph();
	Object.assign(globalThis, { logseq: graph.api });
	const { state, client } = server();
	const settings: Settings = {
		server: 'https://readmeliora.com',
		folder: 'ReadMeliora',
		highlights: true,
		syncMinutes: 0,
		deletedHighlights: 'remove',
		filter: { labels: [], onlyWithNotes: false },
		fullText: false,
		allItems: true,
		dailyNote: false,
		templates: { name: '', header: '', highlight: '' },
		...changes
	};
	const sync = syncer(() => GraphWriter.open(settings, 'g', () => {}), client);
	const library = 'ReadMeliora/Library/On slow mornings';
	const highlightPage = 'ReadMeliora/Highlights/On slow mornings';
	const blocks = (name = library) => graph.page(name)?.blocks ?? [];
	const all = (name = library) => JSON.stringify(blocks(name));
	return { graph, state, sync, library, highlightPage, blocks, all };
}

test('Logseq: a Library Page waits for its text, is filled, linked, and refilled on a new version', async () => {
	const l = logseqApp();
	l.state.offline = true;
	l.state.feed = [article()];
	await l.sync();
	assert.match(l.blocks()[1].content, /^readmeliora-placeholder:: [0-9a-f]{8}\nThe text has not been fetched/);
	assert.match(l.blocks()[0].content, /highlights:: \[\[ReadMeliora\/Highlights\/On slow mornings\]\]/);
	assert.match(l.blocks(l.highlightPage)[0].content, /full-text:: \[\[ReadMeliora\/Library\/On slow mornings\]\]/);
	l.state.offline = false;
	await l.sync();
	assert.deepEqual(l.blocks().map((block) => block.content.split('\n').at(-1)), [l.blocks()[0].content.split('\n').at(-1), 'Full text']);
	assert.equal(l.blocks()[1].children[0].content, 'First text.');
	await l.sync();
	assert.equal(l.state.fetched, 1);
	l.state.text = 'Second text.';
	l.state.feed = [article({ textVersion: 'v2' })];
	await l.sync();
	assert.equal(l.blocks().length, 2);
	assert.equal(l.blocks()[1].children[0].content, 'Second text.');
});

test('Logseq: a deleted Item’s page is deleted unless the user wrote on it', async () => {
	const l = logseqApp();
	l.state.feed = [article()];
	await l.sync();
	l.state.feed = [gone(1)];
	await l.sync();
	assert.equal(l.graph.page(l.library), undefined);
	assert.doesNotMatch(l.all(l.highlightPage), /full-text/);

	const own = logseqApp();
	own.state.feed = [plain()];
	await own.sync();
	await own.graph.Editor.appendBlockInPage(own.library, 'mine');
	own.state.feed = [gone()];
	await own.sync();
	assert.match(own.all(), /mine/);
	assert.match(own.blocks()[0].content, /status:: deleted/);
	assert.doesNotMatch(own.blocks()[0].content, /readmeliora-text-id/);

	const kept = logseqApp({ deletedHighlights: 'keep' });
	kept.state.offline = true;
	kept.state.feed = [plain()];
	await kept.sync();
	kept.state.feed = [gone()];
	await kept.sync();
	assert.match(kept.blocks()[0].content, /readmeliora-text-id[\s\S]*status:: deleted/);
	assert.match(kept.blocks()[1].content, /Deleted in ReadMeliora/);
});

test('Logseq: the user’s own status property is left as it is', async () => {
	const l = logseqApp();
	l.state.feed = [article()];
	await l.sync();
	const [first] = l.blocks();
	await l.graph.Editor.updateBlock(first.uuid, first.content.replace('status:: inbox', 'status:: to quote'));
	l.state.feed = [article({ read: true })];
	await l.sync();
	assert.match(l.blocks()[0].content, /status:: to quote/);
	assert.match(l.blocks(l.highlightPage)[0].content, /status:: library/);
});

/** Swaps a fake's method for one that fails, until the returned function puts it back. */
function breaking<T extends object>(target: T, name: keyof T): () => void {
	const real = target[name];
	target[name] = (async () => {
		throw new Error('boom');
	}) as T[keyof T];
	return () => void (target[name] = real);
}

test('Obsidian: a note whose properties could not be written is found by its id, not made twice', async () => {
	const o = obsidian();
	o.state.feed = [article()];
	const mend = breaking(o.vault.app.fileManager, 'processFrontMatter');
	assert.equal((await o.sync()).failed, 1);
	assert.equal(o.vault.properties(o.library)['readmeliora-text-id'], 'item:a');
	assert.equal(o.vault.properties(o.highlightNote)['readmeliora-id'], 'item:a');
	mend();
	assert.equal((await o.sync()).failed, 0);
	assert.deepEqual(o.vault.files().map((file) => file.path).sort(), [o.highlightNote, o.library]);
	assert.equal(o.vault.properties(o.library).status, 'inbox');
	assert.equal(o.vault.properties(o.highlightNote).title, 'On slow mornings');
});

test('Logseq: a page left without its properties is taken over, and counts as made', async () => {
	const l = logseqApp();
	l.state.feed = [article()];
	const mend = breaking(l.graph.Editor, 'appendBlockInPage');
	assert.equal((await l.sync()).failed, 1);
	mend();
	const result = await l.sync();
	assert.deepEqual([result.failed, result.created], [0, 2]);
	assert.deepEqual([...l.graph.pages.values()].map((page) => page.name).sort(), [l.highlightPage, l.library]);
	assert.match(l.blocks()[0].content, /readmeliora-text-id:: item:a/);
});

test('Logseq: a page with only empty blocks is taken over, one with anything on it is not', async () => {
	const blank = logseqApp();
	await blank.graph.Editor.createPage(blank.library);
	await blank.graph.Editor.appendBlockInPage(blank.library, '');
	blank.state.feed = [plain()];
	await blank.sync();
	assert.equal(blank.graph.pages.size, 1);
	assert.match(blank.blocks()[0].content, /readmeliora-text-id:: item:a/);

	for (const nested of [false, true]) {
		const own = logseqApp();
		await own.graph.Editor.createPage(own.library);
		const block = await own.graph.Editor.appendBlockInPage(own.library, nested ? '' : 'mine');
		if (nested) await own.graph.Editor.insertBlock(block.uuid, 'mine', { sibling: false, before: false });
		own.state.feed = [plain()];
		await own.sync();
		assert.equal(own.blocks().length, 1);
		assert.ok(own.graph.page(`${own.library} 2`));
	}
});

test('Logseq: text that could not be added is written again, and the placeholder stays until then', async () => {
	// Failing outright, and adding nothing without saying so.
	for (const silent of [false, true]) {
		const l = logseqApp();
		l.state.feed = [article()];
		const real = l.graph.Editor.insertBatchBlock;
		l.graph.Editor.insertBatchBlock = async () => {
			if (!silent) throw new Error('boom');
		};
		assert.equal((await l.sync()).waiting, 1);
		assert.ok(l.all().includes(TEXT_WAITING));
		l.graph.Editor.insertBatchBlock = real;
		l.state.feed = [];
		assert.equal((await l.sync()).waiting, 0);
		assert.equal(l.blocks().length, 2);
		assert.equal(l.blocks()[1].children[0].content, 'First text.');
		assert.ok(!l.all().includes(TEXT_WAITING));
	}
});

test('Logseq: text added only in part is written again whole', async () => {
	const l = logseqApp();
	l.state.text = 'One.\n\nTwo.\n\nThree.';
	l.state.feed = [article()];
	const real = l.graph.Editor.insertBatchBlock;
	l.graph.Editor.insertBatchBlock = async (uuid, batch) => {
		await real(uuid, batch.slice(0, 1));
		throw new Error('boom');
	};
	assert.equal((await l.sync()).waiting, 1);
	l.graph.Editor.insertBatchBlock = real;
	await l.sync();
	assert.equal(l.blocks().length, 2);
	assert.deepEqual(l.blocks()[1].children.map((block) => block.content), ['One.', 'Two.', 'Three.']);
	assert.ok(!l.all().includes(TEXT_WAITING));
});

test('Logseq: text the user changed is not fetched again, and is kept beside a newer one', async () => {
	const l = logseqApp();
	l.state.feed = [article()];
	await l.sync();
	await l.graph.Editor.updateBlock(l.blocks()[1].children[0].uuid, 'mine');
	await l.sync();
	assert.equal(l.state.fetched, 1);
	l.state.text = 'Second text.';
	l.state.feed = [article({ textVersion: 'v2' })];
	await l.sync();
	assert.deepEqual(l.blocks().slice(1).map((block) => block.children[0].content), ['mine', 'Second text.']);
});

test('An empty text becomes a link, and is fetched once', async () => {
	const link = '[Open in ReadMeliora](https://readmeliora.com/app/library/a)';
	const l = logseqApp();
	const o = obsidian();
	for (const app of [l, o]) {
		app.state.text = '';
		app.state.feed = [article()];
		await app.sync();
		await app.sync();
		assert.equal(app.state.fetched, 1);
	}
	assert.equal(l.blocks()[1].children[0].content, link);
	assert.ok(!l.all().includes(TEXT_WAITING));
	assert.ok(o.content().includes(link));
	l.state.text = 'Now there is text.';
	l.state.feed = [article({ textVersion: 'v2' })];
	await l.sync();
	assert.equal(l.blocks().length, 2);
	assert.equal(l.blocks()[1].children[0].content, 'Now there is text.');
});

test('Logseq: nothing is written once the graph is switched, even mid page', async () => {
	const writes = ['createPage', 'deletePage', 'appendBlockInPage', 'insertBlock', 'insertBatchBlock', 'updateBlock', 'removeBlock'] as const;
	// The graph changes after each write in turn, through making, updating and deleting pages.
	const steps = [
		[article({ highlights: ['h1', 'h2'].map((id) => highlight({ id })) })],
		[article({ read: true, textVersion: 'v2', highlights: [highlight({ id: 'h2', note: 'n' })] })],
		[gone(1)]
	];
	let switched = 0;
	for (let limit = 1; limit === 1 || switched === limit - 1; limit += 1) {
		const l = logseqApp();
		let count = 0;
		let late = 0;
		l.graph.api.App.getCurrentGraph = async () => ({ url: count < limit ? 'g' : 'other' });
		for (const name of writes) {
			const real = l.graph.Editor[name] as (...args: unknown[]) => Promise<unknown>;
			Object.assign(l.graph.Editor, {
				[name]: async (...args: unknown[]) => {
					if (count >= limit) late += 1;
					count += 1;
					return real(...args);
				}
			});
		}
		for (const [index, feed] of steps.entries()) {
			l.state.feed = feed;
			l.state.text = `Text ${index}.`;
			await l.sync().catch((cause: Error) => assert.match(cause.message, /graph was changed/));
		}
		assert.equal(late, 0, `after write ${limit}`);
		switched = Math.min(count, limit);
	}
});
