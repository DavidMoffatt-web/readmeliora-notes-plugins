import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Client } from '../core/client.ts';
import { StopSync, runSync, type NoteWriter, type Progress, type SyncOptions } from '../core/sync.ts';
import type { SyncedNote } from '../core/types.ts';
import { note } from './fixtures.ts';

const a = note({ key: 'item:a', textPath: '/api/sync/items/a/text' });
const b = note({ key: 'item:b', labels: [], textPath: '/api/sync/items/b/text' });

function setup(pages: SyncedNote[][], changes: Partial<SyncOptions> = {}, existing: string[] = [], textStatus: Record<string, number> = {}) {
	const written: string[] = [];
	const texts: string[] = [];
	const saved: Progress[] = [];
	const cursors: string[] = [];
	const known = new Set(existing);
	const client = {
		highlights: async (cursor: string) => {
			cursors.push(cursor);
			const index = cursors.length - 1;
			return { full: false, hasMore: index < pages.length - 1, cursor: `c${index + 1}`, notes: pages[index] };
		},
		itemText: async (path: string) => {
			const status = textStatus[path];
			if (status) throw new ApiError('no', status);
			return { text: { id: path, title: 't', url: null, markdown: 'm', updatedAt: null, truncated: false }, etag: '"e"' };
		}
	} as unknown as Client;
	const writer: NoteWriter = {
		exists: (key) => known.has(key),
		write: async (n) => {
			const status = known.has(n.key) ? 'updated' : 'created';
			known.add(n.key);
			written.push(n.key);
			return { status, link: n.key, highlights: 1 };
		},
		writeText: async (key) => void texts.push(key),
		hasText: () => true
	};
	const run = () =>
		runSync({
			client,
			writer,
			filter: { labels: [], onlyWithNotes: false },
			cursor: 'start',
			pendingText: [],
			fullText: false,
			save: async (progress) => void saved.push(progress),
			...changes
		});
	return { run, written, texts, saved, cursors };
}

test('pages are written and the cursor saved after each', async () => {
	const s = setup([[a], [b]]);
	const result = await s.run();
	assert.deepEqual(s.cursors, ['start', 'c1']);
	assert.deepEqual(s.saved.map((p) => p.cursor), ['c1', 'c2', 'c2']);
	assert.equal(result.created, 2);
	assert.equal(result.highlights, 2);
	assert.deepEqual(s.texts, []);
});

test('the filter stops new notes but not updates to existing ones', async () => {
	const filter = { labels: ['Essays'], onlyWithNotes: false };
	const fresh = setup([[a, b]], { filter });
	await fresh.run();
	assert.deepEqual(fresh.written, ['item:a']);
	const later = setup([[a, b]], { filter }, ['item:b']);
	await later.run();
	assert.deepEqual(later.written, ['item:a', 'item:b']);
});

test('one note is resynced from the start without saving progress', async () => {
	const s = setup([[a], [b]], { only: 'item:b', fullText: true, refetchText: true }, ['item:a', 'item:b']);
	const result = await s.run();
	assert.deepEqual(s.cursors, ['', 'c1']);
	assert.deepEqual(s.written, ['item:b']);
	assert.deepEqual(s.texts, ['item:b']);
	assert.deepEqual(s.saved, []);
	assert.ok(result.found);
});

test('full text is fetched for new notes only, or again on resync', async () => {
	const s = setup([[a, b]], { fullText: true }, ['item:a']);
	await s.run();
	assert.deepEqual(s.texts, ['item:b']);
	const again = setup([[a, b]], { fullText: true, refetchText: true }, ['item:a']);
	await again.run();
	assert.deepEqual(again.texts, ['item:a', 'item:b']);
});

test('a 429 leaves the text for the next sync, and a missing one counts as a failed try', async () => {
	const limited = setup([[a, b]], { fullText: true }, [], { '/api/sync/items/a/text': 429 });
	await limited.run();
	assert.deepEqual(limited.texts, []);
	const pending = limited.saved.at(-1)?.pendingText ?? [];
	assert.deepEqual(pending.map((p) => p.key), ['item:a', 'item:b']);

	const next = setup([[]], { fullText: true, pendingText: pending }, ['item:a', 'item:b'], { '/api/sync/items/a/text': 404 });
	await next.run();
	assert.deepEqual(next.texts, ['item:b']);
	assert.deepEqual(next.saved.at(-1)?.pendingText.map((p) => [p.key, p.failures]), [['item:a', 1]]);
});

test('a revoked key stops the sync', async () => {
	const s = setup([[a]], { fullText: true }, [], { '/api/sync/items/a/text': 401 });
	await assert.rejects(s.run(), (cause) => cause instanceof ApiError && cause.status === 401);
});

/** A feed by cursor, with a writer and a client that fail on demand. */
function feed(notes: Record<string, SyncedNote[]>) {
	const state = {
		broken: new Set<string>(),
		textErrors: {} as Record<string, number>,
		asked: [] as string[],
		etags: [] as string[],
		written: [] as string[],
		texts: new Set<string>(),
		unchanged: false
	};
	const order = Object.keys(notes);
	const client = {
		highlights: async (cursor: string) => {
			state.asked.push(cursor);
			const index = Math.max(0, order.indexOf(cursor));
			return { full: false, hasMore: index < order.length - 1, cursor: order[index + 1] ?? 'end', notes: notes[order[index]] };
		},
		itemText: async (path: string, etag = '') => {
			state.etags.push(etag);
			const status = state.textErrors[path];
			if (status !== undefined) throw new ApiError('no', status);
			if (state.unchanged && etag) return null;
			return { text: { id: 'i', title: 't', url: null, markdown: 'm', updatedAt: null, truncated: false }, etag: '"e1"' };
		}
	} as unknown as Client;
	const known = new Set<string>();
	const writer: NoteWriter = {
		exists: (key) => known.has(key),
		write: async (n) => {
			if (state.broken.has(n.key)) throw new Error(`bad ${n.key}`);
			const status = known.has(n.key) ? 'unchanged' : 'created';
			known.add(n.key);
			state.written.push(n.key);
			return { status, link: n.key, highlights: 1 };
		},
		writeText: async (key) => void state.texts.add(key),
		hasText: (key) => state.texts.has(key)
	};
	let progress: Progress = { cursor: order[0], pendingText: [], texts: [], failed: [] };
	const run = (changes: Partial<SyncOptions> = {}) =>
		runSync({
			client,
			writer,
			filter: { labels: [], onlyWithNotes: false },
			...progress,
			fullText: false,
			save: async (next) => void (progress = next),
			...changes
		});
	return { state, run, progress: () => progress };
}

const writerFor = (f: ReturnType<typeof feed>): NoteWriter => ({
	exists: () => false,
	write: async (n) => ({ status: 'updated', link: n.key, highlights: 1 }),
	writeText: async (key) => void f.state.texts.add(key),
	hasText: (key) => f.state.texts.has(key)
});

test('one bad note does not stop the others, and is tried again', async () => {
	const c = note({ key: 'item:c' });
	const f = feed({ p1: [a], p2: [b, c], end: [] });
	f.state.broken.add('item:b');
	const first = await f.run();
	assert.deepEqual(f.state.written, ['item:a', 'item:c']);
	assert.deepEqual([first.failed, first.newFailures, first.failure], [1, 1, 'bad item:b']);
	assert.deepEqual(f.progress().failed, [{ key: 'item:b', since: 'p2' }]);
	assert.equal(f.progress().cursor, 'end');

	const second = await f.run();
	assert.deepEqual([second.failed, second.newFailures], [1, 0]);
	assert.equal(f.state.asked.at(-2), 'p2');

	f.state.broken.clear();
	const third = await f.run();
	assert.equal(third.failed, 0);
	assert.ok(f.state.written.includes('item:b'));
	assert.deepEqual(f.progress().failed, []);
});

test('a failed note that is gone from ReadMeliora is forgotten', async () => {
	const f = feed({ p1: [], end: [] });
	await f.run({ failed: [{ key: 'item:gone', since: 'p1' }] });
	assert.deepEqual(f.progress().failed, []);
});

test('a graph switch or revoked key still stops everything', async () => {
	for (const cause of [new StopSync('switched'), new ApiError('revoked', 401)]) {
		const writer: NoteWriter = {
			exists: () => true,
			write: async () => Promise.reject(cause),
			writeText: async () => {},
			hasText: () => false
		};
		await assert.rejects(feed({ p1: [a] }).run({ writer }), (thrown) => thrown === cause);
	}
});

test('a failing text is skipped, and dropped after three tries', async () => {
	const f = feed({ p1: [a, b], end: [] });
	f.state.textErrors['/api/sync/items/a/text'] = 500;
	await f.run({ fullText: true });
	assert.deepEqual([...f.state.texts], ['item:b']);
	assert.equal(f.progress().pendingText[0].failures, 1);
	await f.run({ fullText: true });
	await f.run({ fullText: true });
	assert.deepEqual(f.progress().pendingText, []);
});

test('only the allowance and being offline stop the text queue', async () => {
	for (const status of [429, 0]) {
		const f = feed({ p1: [a, b], end: [] });
		f.state.textErrors['/api/sync/items/a/text'] = status;
		await f.run({ fullText: true });
		assert.equal(f.state.texts.size, 0);
		assert.deepEqual(f.progress().pendingText.map((p) => [p.key, p.failures ?? 0]), [['item:a', 0], ['item:b', 0]]);
	}
});

test('text is fetched again when its version changes', async () => {
	const at = (textVersion: string) => [note({ key: 'item:a', textPath: '/api/t', textVersion })];
	const f = feed({ p1: at('v1'), end: [] });
	await f.run({ fullText: true });
	const again = async (textVersion: string) => {
		const next = feed({ p1: at(textVersion) });
		next.state.texts.add('item:a');
		await next.run({ ...f.progress(), cursor: 'p1', fullText: true, writer: { ...writerFor(next), exists: () => true } });
		return next;
	};
	assert.deepEqual((await again('v1')).state.etags, []);
	const changed = await again('v2');
	assert.deepEqual(changed.state.etags, ['"e1"']);
	assert.deepEqual(changed.progress().texts, [{ key: 'item:a', version: 'v2', etag: '"e1"' }]);
});

test('a version that changes during one sync is the one recorded', async () => {
	const at = (textVersion: string) => [note({ key: 'item:a', textPath: '/api/t', textVersion })];
	const f = feed({ p1: at('v1'), p2: at('v2') });
	await f.run({ fullText: true });
	assert.equal(f.state.etags.length, 1);
	assert.equal(f.progress().texts[0].version, 'v2');
});

test('resync asks by ETag, and not at all for the version already saved', async () => {
	const v1 = note({ key: 'item:a', textPath: '/api/t', textVersion: 'v1' });
	const f = feed({ p1: [v1] });
	await f.run({ fullText: true });
	await f.run({ cursor: '', fullText: true, refetchText: true });
	assert.equal(f.state.etags.length, 1);

	const old = feed({ p1: [note({ key: 'item:a', textPath: '/api/t' })] });
	await old.run({ fullText: true });
	old.state.unchanged = true;
	await old.run({ cursor: '', fullText: true, refetchText: true });
	assert.deepEqual(old.state.etags, ['', '"e1"']);
	assert.deepEqual(old.progress().pendingText, []);
	// Text that was deleted is asked for plainly, so it comes back.
	old.state.texts.clear();
	await old.run({ cursor: '', fullText: true, refetchText: true });
	assert.equal(old.state.etags.at(-1), '');
	assert.ok(old.state.texts.has('item:a'));
});

test('only matches the key as the notes app holds it', async () => {
	const f = feed({ p1: [note({ key: 'a\nb' })] });
	const writer: NoteWriter = {
		exists: () => true,
		write: async () => ({ status: 'updated', link: 'x', highlights: 0 }),
		writeText: async () => {},
		hasText: () => false,
		idFor: (key) => key.replace('\n', '\\n')
	};
	assert.ok((await f.run({ writer, only: 'a\\nb' })).found);
});
