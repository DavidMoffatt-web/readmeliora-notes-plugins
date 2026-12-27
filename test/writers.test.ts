// The writer driven by the sync, over an in-memory vault.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { App } from 'obsidian';
import type { Client } from '../core/client.ts';
import { TEXT_WAITING, textPathFor } from '../core/library.ts';
import { runSync, type NoteWriter, type Progress, type SyncOptions } from '../core/sync.ts';
import type { SyncedNote } from '../core/types.ts';
import { readSettings, type ReadMelioraSettings } from '../obsidian/settings.ts';
import { highlight, note } from './fixtures.ts';

registerHooks({
	resolve(specifier, context, next) {
		if (specifier === 'obsidian') return { url: new URL('./fakes/obsidian.ts', import.meta.url).href, shortCircuit: true };
		return next(specifier, context);
	}
});
const { VaultWriter } = await import('../obsidian/vault-sync.ts');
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

test('a Library Note waits for its text, is then filled, and both notes link to each other', async () => {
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

test('properties change without fetching, the text only when its version does', async () => {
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

test('writing inside the text is kept when a newer text arrives', async () => {
	const o = obsidian();
	o.state.feed = [article()];
	await o.sync();
	o.edit((content) => content.replace('First text.', 'First ==text==.'));
	o.state.text = 'Second text.';
	o.state.feed = [article({ textVersion: 'v2' })];
	await o.sync();
	assert.match(o.content(), /Second text\.[\s\S]*readmeliora:end %%[\s\S]*First ==text==\./);
});

test('an Item with no text gets a link, and no Highlight Note without highlights', async () => {
	const o = obsidian();
	o.state.feed = [plain({ textPath: null, textVersion: null })];
	const result = await o.sync();
	assert.deepEqual([result.created, result.waiting, result.links, o.state.fetched], [1, 0, [], 0]);
	assert.match(o.content(), /\[Open in ReadMeliora\]\(https:\/\/readmeliora\.com\/app\/library\/abc\)/);
	assert.equal(o.vault.file(o.highlightNote), null);
});

test('a deleted Item’s Library Note is trashed when nothing in it is the user’s', async () => {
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

test('a Library Note the user wrote in stays, unlinked and marked deleted', async () => {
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

test('with keep, the Library Note stays and is marked deleted', async () => {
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

test('highlights off leaves Highlight Notes alone, and labels apply to both', async () => {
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

test('same titles are numbered, and a moved note is found by its id', async () => {
	const o = obsidian();
	o.state.feed = [plain(), plain({ key: 'item:b', itemId: 'b' })];
	await o.sync();
	assert.ok(o.vault.file('ReadMeliora/Library/On slow mornings 2.md'));
	assert.equal((await o.sync()).created, 0);
});

test('highlights off lists a highlighted article’s Library Note, never another Item’s', async () => {
	const o = obsidian();
	o.state.feed = [article(), plain({ key: 'item:b', itemId: 'b' })];
	const result = await o.sync({ highlights: false });
	assert.deepEqual(result.links, ['ReadMeliora/Library/On slow mornings']);
});

/** Swaps a fake's method for one that fails, until the returned function puts it back. */
function breaking<T extends object>(target: T, name: keyof T): () => void {
	const real = target[name];
	target[name] = (async () => {
		throw new Error('boom');
	}) as T[keyof T];
	return () => void (target[name] = real);
}

test('a note whose properties could not be written is found by its id, not made twice', async () => {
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

test('An empty text becomes a link, and is fetched once', async () => {
	const o = obsidian();
	o.state.text = '';
	o.state.feed = [article()];
	await o.sync();
	await o.sync();
	assert.equal(o.state.fetched, 1);
	assert.ok(o.content().includes('[Open in ReadMeliora](https://readmeliora.com/app/library/a)'));
});
