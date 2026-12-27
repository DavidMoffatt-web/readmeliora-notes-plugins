import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Client } from '../core/client.ts';
import { readFailed } from '../core/settings.ts';
import { textPathFor } from '../core/library.ts';
import {
	RETRY_AFTER_MS,
	StopSync,
	TEXT_SAVE_MS,
	coverage,
	pairingGuard,
	retryDue,
	runSync,
	widened,
	type NoteWriter,
	type Progress,
	type SyncOptions
} from '../core/sync.ts';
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
	const libraries = new Set(existing);
	const asked: string[] = [];
	const client = {
		note: async (key: string) => {
			asked.push(key);
			return pages.flat().find((n) => n.key === key) ?? null;
		},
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
		hasLibrary: (key) => libraries.has(key),
		writeLibrary: async (n) => {
			const status = libraries.has(n.key) ? 'unchanged' : 'created';
			libraries.add(n.key);
			return { status, link: `lib:${n.key}`, highlights: 0 };
		},
		removeLibrary: async (key) => (libraries.delete(key) ? 'updated' : 'unchanged'),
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
			highlights: true,
			fullText: false,
			allItems: false,
			scope: 'highlights',
			save: async (progress) => void saved.push(progress),
			...changes
		});
	return { run, written, texts, saved, cursors, asked };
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

test('one note is resynced on its own, its text saved and the cursor left alone', async () => {
	const queued = { key: 'item:a', version: null, failures: 0, highlighted: true };
	const changes = { only: 'item:b', fullText: true, refetchText: true, pendingText: [queued] };
	const s = setup([[a], [b]], changes, ['item:a', 'item:b']);
	const result = await s.run();
	assert.deepEqual([s.cursors, s.asked], [[], ['item:b']]);
	assert.deepEqual(s.written, ['item:b']);
	assert.deepEqual(s.texts, ['item:b']);
	const last = s.saved.at(-1);
	assert.equal(last?.cursor, 'start');
	assert.deepEqual(last?.pendingText, [queued]);
	assert.deepEqual(last?.texts.map((t) => t.key), ['item:b']);
	assert.ok(result.found);

	const off = setup([[b]], { only: 'item:b', pendingText: [queued] }, ['item:b']);
	await off.run();
	assert.deepEqual(off.saved.at(-1)?.pendingText, [queued]);
});

test('full text is fetched for notes that have none, or again on resync', async () => {
	const texts = [{ key: 'item:a', version: '', etag: '' }];
	const s = setup([[a, b]], { fullText: true, texts }, ['item:a', 'item:b']);
	await s.run();
	assert.deepEqual(s.texts, ['item:b']);
	const again = setup([[a, b]], { fullText: true, refetchText: true, texts }, ['item:a', 'item:b']);
	await again.run();
	assert.deepEqual(again.texts, ['item:a', 'item:b']);
});

test('turning full text on goes through the notes already there once', async () => {
	const s = setup([[a], [b]], { fullText: true }, ['item:a', 'item:b']);
	await s.run();
	assert.deepEqual(s.cursors, ['', 'c1']);
	assert.ok(s.saved.every((p) => p.scope === 'highlights fullText'));
	const next = setup([[]], { fullText: true, scope: 'highlights fullText' });
	await next.run();
	assert.deepEqual(next.cursors, ['start']);
	const one = setup([[a]], { fullText: true, only: 'item:a' }, ['item:a']);
	await one.run();
	assert.deepEqual([one.saved.at(-1)?.cursor, one.saved.at(-1)?.scope], ['start', 'highlights']);
});

test('only widening what syncs starts over', async () => {
	assert.equal(coverage({ highlights: true, fullText: false, allItems: true }), 'highlights fullText allItems');
	assert.ok(widened('', 'highlights'));
	assert.ok(widened('highlights fullText', 'highlights fullText allItems'));
	assert.ok(widened('fullText allItems', 'highlights'));
	assert.ok(!widened('highlights fullText allItems', 'highlights fullText'));
	for (const [scope, changes, from] of [
		['highlights', { allItems: true }, ''],
		['highlights fullText allItems', { allItems: false, fullText: true }, 'start'],
		['highlights fullText allItems', {}, 'start'],
		['highlights fullText allItems', { highlights: false, allItems: true }, 'start'],
		['fullText allItems', { allItems: true }, ''],
		['highlights fullText', { fullText: true }, 'start']
	] as const) {
		const s = setup([[]], { scope, ...changes });
		await s.run();
		assert.deepEqual(s.cursors, [from], `${scope} ${JSON.stringify(changes)}`);
	}
});

test('a 429 leaves the text for the next sync, and a missing one counts as a failed try', async () => {
	const limited = setup([[a, b]], { fullText: true }, [], { '/api/sync/items/a/text': 429 });
	await limited.run();
	assert.deepEqual(limited.texts, []);
	const pending = limited.saved.at(-1)?.pendingText ?? [];
	assert.deepEqual(pending.map((p) => p.key), ['item:a', 'item:b']);

	const next = setup([[]], { fullText: true, scope: 'highlights fullText', pendingText: pending }, ['item:a', 'item:b'], { '/api/sync/items/a/text': 404 });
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
		notesAsked: [] as string[],
		noteError: null as number | null,
		etags: [] as string[],
		written: [] as string[],
		texts: new Set<string>(),
		unchanged: false
	};
	const order = Object.keys(notes);
	const client = {
		note: async (key: string) => {
			state.notesAsked.push(key);
			if (state.noteError !== null) throw new ApiError('no', state.noteError);
			return Object.values(notes).flat().find((n) => n.key === key) ?? null;
		},
		highlights: async (cursor: string) => {
			state.asked.push(cursor);
			const index = cursor ? order.indexOf(cursor) : 0;
			if (index < 0) return { full: false, hasMore: false, cursor, notes: [] };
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
	const libraries = new Set<string>();
	const writer: NoteWriter = {
		exists: (key) => known.has(key),
		write: async (n) => {
			if (state.broken.has(n.key)) throw new Error(`bad ${n.key}`);
			const status = known.has(n.key) ? 'unchanged' : 'created';
			known.add(n.key);
			state.written.push(n.key);
			return { status, link: n.key, highlights: 1 };
		},
		hasLibrary: (key) => libraries.has(key),
		writeLibrary: async (n) => {
			const status = libraries.has(n.key) ? 'unchanged' : 'created';
			libraries.add(n.key);
			return { status, link: n.key, highlights: 0 };
		},
		removeLibrary: async (key) => (libraries.delete(key) ? 'updated' : 'unchanged'),
		writeText: async (key) => void state.texts.add(key),
		hasText: (key) => state.texts.has(key)
	};
	let progress: Progress = { cursor: order[0], pendingText: [], texts: [], failed: [], scope: 'highlights fullText' };
	const run = (changes: Partial<SyncOptions> = {}) =>
		runSync({
			client,
			writer,
			filter: { labels: [], onlyWithNotes: false },
			...progress,
			highlights: true,
			fullText: false,
			allItems: false,
			save: async (next) => void (progress = next),
			...changes
		});
	return { state, run, progress: () => progress };
}

const tries = (f: ReturnType<typeof feed>) => f.progress().failed.map((entry) => [entry.key, entry.tries]);

const library: Pick<NoteWriter, 'hasLibrary' | 'writeLibrary' | 'removeLibrary'> = {
	hasLibrary: () => true,
	writeLibrary: async (n) => ({ status: 'unchanged', link: n.key, highlights: 0 }),
	removeLibrary: async () => 'unchanged'
};

const writerFor = (f: ReturnType<typeof feed>): NoteWriter => ({
	...library,
	exists: () => false,
	write: async (n) => ({ status: 'updated', link: n.key, highlights: 1 }),
	writeText: async (key) => void f.state.texts.add(key),
	hasText: (key) => f.state.texts.has(key)
});

test('a note that always fails does not stop later changes, and the feed is never rewound', async () => {
	const c = note({ key: 'item:c' });
	const feeds: Record<string, SyncedNote[]> = { p1: [a], p2: [b, c] };
	const f = feed(feeds);
	f.state.broken.add('item:b');
	const first = await f.run();
	assert.deepEqual(f.state.written, ['item:a', 'item:c']);
	assert.deepEqual([first.failed, first.newFailures, first.failure], [1, 1, 'bad item:b']);
	assert.deepEqual(tries(f), [['item:b', 1]]);
	// Sent by the feed, so not asked for again.
	assert.deepEqual(f.state.notesAsked, []);
	assert.equal(f.progress().cursor, 'end');

	const second = await f.run();
	assert.deepEqual([second.failed, second.newFailures], [1, 0]);
	await f.run();
	assert.deepEqual(tries(f), [['item:b', 3]]);
	assert.deepEqual(f.state.asked, ['p1', 'p2', 'end', 'end']);

	// Three tries, then daily: this one waits.
	const waiting = await f.run();
	assert.deepEqual([waiting.failed, f.state.notesAsked.length], [0, 2]);
	assert.deepEqual(tries(f), [['item:b', 3]]);
	await f.run({ manual: true });
	assert.deepEqual(tries(f), [['item:b', 4]]);
	const yesterday = new Date(Date.now() - RETRY_AFTER_MS - 1000).toISOString();
	await f.run({ failed: [{ key: 'item:b', tries: 4, triedAt: yesterday }] });
	assert.deepEqual(tries(f), [['item:b', 5]]);

	f.state.broken.clear();
	const fixed = await f.run({ manual: true });
	assert.equal(fixed.failed, 0);
	assert.ok(f.state.written.includes('item:b'));
	assert.deepEqual(f.progress().failed, []);
});

test('a failed note that is gone from ReadMeliora is forgotten', async () => {
	const f = feed({ p1: [] });
	await f.run({ failed: [{ key: 'item:gone', tries: 1, triedAt: '' }] });
	assert.deepEqual(f.progress().failed, []);
});

test('being offline or over the allowance stops retrying without counting a try', async () => {
	const failed = ['item:a', 'item:b'].map((key) => ({ key, tries: 1, triedAt: '' }));
	for (const status of [0, 429, 500]) {
		const f = feed({ p1: [a, b] });
		f.state.noteError = status;
		await f.run({ cursor: 'end', failed });
		const counted = status === 500;
		assert.equal(f.state.notesAsked.length, counted ? 2 : 1);
		assert.deepEqual(tries(f), [['item:a', counted ? 2 : 1], ['item:b', counted ? 2 : 1]]);
	}
	const revoked = feed({ p1: [a] });
	revoked.state.noteError = 401;
	await assert.rejects(revoked.run({ cursor: 'end', failed }));
});

test('failed notes stored by 0.3.0 are due at once', () => {
	const [entry] = readFailed([{ key: 'k', since: 'c' }]);
	assert.deepEqual(entry, { key: 'k', tries: 0, triedAt: '' });
	assert.ok(retryDue(entry, false, Date.now()));
	assert.ok(retryDue({ key: 'k', tries: 9, triedAt: 'junk' }, false, Date.now()));
});

test('full texts are saved by time, and when the sync stops', async () => {
	const many = Array.from({ length: 23 }, (_, i) => note({ key: `item:${i}`, textPath: textPathFor(`item:${i}`) }));
	const f = feed({ p1: many });
	const counts: number[] = [];
	let clock = 0;
	// A quarter of the interval passes at each look at the clock.
	const now = () => (clock += TEXT_SAVE_MS / 4);
	await f.run({ fullText: true, now, save: async (progress) => void counts.push(progress.texts.length) });
	assert.deepEqual(counts, [0, 4, 8, 12, 16, 20, 23]);

	const stopped = feed({ p1: many });
	stopped.state.textErrors[textPathFor('item:5')] = 401;
	const saved: Progress[] = [];
	await assert.rejects(stopped.run({ fullText: true, save: async (progress) => void saved.push(progress) }));
	assert.equal(saved.at(-1)?.texts.length, 5);
});

test('pairing again during a sync stops its writes and its saves', async () => {
	let key = 'old';
	const stillPaired = pairingGuard('old', () => key);
	const saved: string[] = [];
	const f = feed({ p1: [a], p2: [b] });
	const save = async (progress: Progress) => {
		stillPaired();
		saved.push(progress.cursor);
		key = 'new';
	};
	await assert.rejects(f.run({ save }), StopSync);
	assert.deepEqual(saved, ['p2']);
});

test('a graph switch or revoked key still stops everything', async () => {
	for (const cause of [new StopSync('switched'), new ApiError('revoked', 401)]) {
		const writer: NoteWriter = {
			...library,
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
	const at = (textVersion: string) => [note({ key: 'item:a', textPath: textPathFor('item:a'), textVersion })];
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
	const at = (textVersion: string) => [note({ key: 'item:a', textPath: textPathFor('item:a'), textVersion })];
	const f = feed({ p1: at('v1'), p2: at('v2') });
	await f.run({ fullText: true });
	assert.equal(f.state.etags.length, 1);
	assert.equal(f.progress().texts[0].version, 'v2');
});

test('resync asks by ETag, and not at all for the version already saved', async () => {
	const v1 = note({ key: 'item:a', textPath: textPathFor('item:a'), textVersion: 'v1' });
	const f = feed({ p1: [v1] });
	await f.run({ fullText: true });
	await f.run({ cursor: '', fullText: true, refetchText: true });
	assert.equal(f.state.etags.length, 1);

	const old = feed({ p1: [note({ key: 'item:a', textPath: textPathFor('item:a') })] });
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

test('only asks for the real key behind the one the notes app holds', async () => {
	const f = feed({ p1: [note({ key: 'a\nb' })] });
	const writer: NoteWriter = {
		...library,
		exists: () => true,
		write: async () => ({ status: 'updated', link: 'x', highlights: 0 }),
		writeText: async () => {},
		hasText: () => false,
		// Logseq keeps a line break in a key as two characters.
		keysFor: (id) => [id.replaceAll('\\n', '\n'), id]
	};
	assert.ok((await f.run({ writer, only: 'a\\nb' })).found);
	assert.deepEqual(f.state.notesAsked, ['a\nb']);
	assert.deepEqual(f.state.asked, []);
});

const plainItem = note({ key: 'item:p', highlights: [], textPath: textPathFor('item:p') });

test('"Sync all items" takes every Item, full text only those with Highlights, and neither makes an empty Highlight Note', async () => {
	const all = setup([[a, plainItem]], { allItems: true, scope: '' });
	const result = await all.run();
	assert.deepEqual(all.written, ['item:a']);
	assert.deepEqual(all.texts, ['item:a', 'item:p']);
	assert.deepEqual(result.links, ['item:a']);
	assert.equal(result.created, 3);
	const full = setup([[a, plainItem]], { fullText: true, scope: '' });
	await full.run();
	assert.deepEqual(full.texts, ['item:a']);
});

test('with nothing turned on, a sync asks for nothing and saves nothing', async () => {
	for (const only of [undefined, 'item:a']) {
		const s = setup([[a]], { highlights: false, only });
		const result = await s.run();
		assert.ok(result.off);
		assert.deepEqual([s.cursors, s.asked, s.saved, s.written], [[], [], [], []]);
	}
});

test('turning "Sync all items" off drops the queued texts of Items without Highlights', async () => {
	const pendingText = [
		{ key: 'item:a', version: null, failures: 0, highlighted: true },
		{ key: 'item:p', version: null, failures: 0, highlighted: false }
	];
	const s = setup([[]], { fullText: true, scope: 'highlights fullText allItems', pendingText }, ['item:a', 'item:p']);
	await s.run();
	assert.deepEqual(s.texts, ['item:a']);
	assert.deepEqual(s.saved.at(-1)?.pendingText, []);
	assert.equal(s.saved.at(-1)?.scope, 'highlights fullText');
});

test('an interrupted walk carries on by its cursor, without starting over', async () => {
	const c = note({ key: 'item:c', textPath: textPathFor('item:c') });
	const f = feed({ p1: [a], p2: [c] });
	let pages = 0;
	let kept: Progress | undefined;
	await assert.rejects(
		f.run({
			allItems: true,
			save: async (progress) => {
				pages += 1;
				if (pages > 1) throw new StopSync('closed');
				kept = structuredClone(progress);
			}
		}),
		StopSync
	);
	assert.deepEqual([kept?.cursor, kept?.scope], ['p2', 'highlights fullText allItems']);
	await f.run({ ...kept, allItems: true });
	assert.deepEqual(f.state.asked, ['', 'p2', 'p2']);
	// What was queued before the interruption is fetched too.
	assert.deepEqual([...f.state.texts], ['item:a', 'item:c']);
});

test('a removal that failed is tried again, even when the server no longer has the Item', async () => {
	const removed = note({ key: 'item:a', removed: true, highlights: [] });
	const f = feed({ p1: [removed] });
	let broken = true;
	const taken: string[] = [];
	const writer: NoteWriter = {
		...library,
		exists: () => false,
		write: async () => assert.fail('a deleted Item with no Highlights gets no Highlight Note'),
		removeLibrary: async (key) => {
			if (broken) throw new Error('locked');
			taken.push(key);
			return 'updated';
		},
		writeText: async () => {},
		hasText: () => false
	};
	await f.run({ writer, allItems: true });
	assert.equal(f.progress().failed[0].removed, true);
	assert.deepEqual(readFailed(f.progress().failed), f.progress().failed);
	broken = false;
	const gone = feed({ end: [] });
	await gone.run({ writer, allItems: true, cursor: 'end', failed: f.progress().failed });
	assert.deepEqual(taken, ['item:a']);
	assert.deepEqual(gone.progress().failed, []);
});

test('a Highlight Note that cannot be written does not hold back the Library Note', async () => {
	const f = feed({ p1: [a] });
	f.state.broken.add('item:a');
	const result = await f.run({ allItems: true });
	assert.equal(result.failed, 1);
	assert.deepEqual([...f.state.texts], ['item:a']);
});
