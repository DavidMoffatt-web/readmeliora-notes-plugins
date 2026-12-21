import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Client } from '../core/client.ts';
import { runSync, type NoteWriter, type Progress, type SyncOptions } from '../core/sync.ts';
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
			return { id: path, title: 't', url: null, markdown: 'm', updatedAt: null };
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
		writeText: async (key) => void texts.push(key)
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

test('a 429 leaves the text for the next sync, and a missing one is dropped', async () => {
	const limited = setup([[a, b]], { fullText: true }, [], { '/api/sync/items/a/text': 429 });
	await limited.run();
	assert.deepEqual(limited.texts, []);
	const pending = limited.saved.at(-1)?.pendingText ?? [];
	assert.deepEqual(pending.map((p) => p.key), ['item:a', 'item:b']);

	const next = setup([[]], { fullText: true, pendingText: pending }, ['item:a', 'item:b'], { '/api/sync/items/a/text': 404 });
	await next.run();
	assert.deepEqual(next.texts, ['item:b']);
	assert.deepEqual(next.saved.at(-1)?.pendingText, []);
});

test('a revoked key stops the sync', async () => {
	const s = setup([[a]], { fullText: true }, [], { '/api/sync/items/a/text': 401 });
	await assert.rejects(s.run(), (cause) => cause instanceof ApiError && cause.status === 401);
});
