// The life of a sync, driven through the session both plugins use, with the real sync under it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Client } from '../core/client.ts';
import { createSession, type SyncHost, type SyncTarget } from '../core/session.ts';
import { emptyState, forgottenPairing, newPairing, packState, readState, type SyncState } from '../core/state.ts';
import { StopSync, type NoteWriter } from '../core/sync.ts';
import type { SyncedNote } from '../core/types.ts';
import { note } from './fixtures.ts';

console.error = () => {};

/** Lets everything that is not held back run. */
const settle = () => new Promise((done) => setImmediate(done));

/** A promise a test lets go of when it likes. */
function gate() {
	let open = () => {};
	const shut = new Promise<void>((done) => (open = done));
	return { open, shut };
}

const paired = (changes: Partial<SyncState> = {}): SyncState => ({ ...newPairing('key', 'vault'), cursor: 'c0', scope: 'highlights', ...changes });

function setup(changes: Partial<SyncState> = {}) {
	const fake = {
		state: paired(changes),
		notes: [note({ key: 'item:a' })] as SyncedNote[],
		/** The cursor of every feed request. */
		asked: [] as string[],
		/** Run at each feed request, which fails when it throws. */
		onFeed: async (): Promise<void> => {},
		onWrite: (): void => {},
		onDaily: async (): Promise<void> => {},
		daily: [] as string[],
		said: [] as [string, string][],
		progress: [] as string[],
		running: 0,
		written: new Set<string>()
	};
	const client = {
		highlights: async (cursor: string) => {
			fake.asked.push(cursor);
			await fake.onFeed();
			return { full: false, hasMore: false, cursor: 'c1', notes: fake.notes };
		},
		note: async (key: string) => fake.notes.find((n) => n.key === key) ?? null
	} as unknown as Client;
	const target: SyncTarget = {
		state: () => fake.state,
		save: (next) => void Object.assign(fake.state, next),
		forget: () => void Object.assign(fake.state, forgottenPairing()),
		client: () => client,
		writer: async (_client, check): Promise<NoteWriter & { renderer: { error: null } }> => ({
			renderer: { error: null },
			exists: (key) => fake.written.has(key),
			write: async (n) => {
				fake.onWrite();
				check();
				const status = fake.written.has(n.key) ? 'unchanged' : 'created';
				fake.written.add(n.key);
				return { status, link: n.key, highlights: 1 };
			},
			hasLibrary: () => false,
			writeLibrary: async (n) => ({ status: 'unchanged', link: n.key, highlights: 0 }),
			removeLibrary: async () => 'unchanged',
			writeText: async () => {},
			hasText: () => false
		}),
		choices: () => ({ filter: { labels: [], onlyWithNotes: false }, highlights: true, fullText: false, allItems: false }),
		daily: async (line) => {
			await fake.onDaily();
			fake.daily.push(line);
		}
	};
	const host: SyncHost = {
		app: 'logseq',
		words: { place: 'graph', note: 'page', daily: 'journal' },
		say: (text, level) => void fake.said.push([text, level]),
		started: (message) => {
			if (message !== null) fake.progress.push(message);
			fake.running += 1;
			return () => void (fake.running -= 1);
		},
		target: () => target
	};
	return { fake, session: createSession(host) };
}

const synced: [string, string] = ['1 new note.', 'success'];
const revoked = async () => {
	throw new ApiError('no', 401);
};

test('a second start while a sync runs is turned away, aloud unless it is quiet', async () => {
	const { fake, session } = setup();
	const held = gate();
	fake.onFeed = () => held.shut;
	const first = session.sync({ quiet: true });
	await settle();
	await session.sync({ quiet: true });
	assert.deepEqual(fake.said, []);
	await session.sync({ quiet: false });
	assert.deepEqual(fake.said, [['already syncing.', 'warning']]);
	assert.equal(await session.alone(async () => assert.fail('ran beside a sync')), false);
	held.open();
	await first;
	assert.deepEqual([fake.asked.length, fake.running], [1, 0]);
});

test('a sync asked for during a run follows it, quietly, once', async () => {
	const { fake, session } = setup();
	const held = gate();
	fake.onFeed = () => held.shut;
	const first = session.sync({ quiet: false });
	await settle();
	session.soon(false);
	session.soon(true);
	assert.equal(fake.asked.length, 1);
	held.open();
	await first;
	await settle();
	assert.deepEqual(fake.asked, ['c0', 'c1']);
	assert.deepEqual(fake.progress, ['syncing…']);
	assert.deepEqual(fake.said, [synced]);
});

test('work done alone holds syncs back, and one asked for meanwhile follows it', async () => {
	const { fake, session } = setup();
	const held = gate();
	const work = session.alone(() => held.shut);
	session.soon(false);
	assert.equal(fake.asked.length, 0);
	held.open();
	assert.equal(await work, true);
	await settle();
	assert.equal(fake.asked.length, 1);
});

test('a revoked key forgets the pairing and says so once', async () => {
	const { fake, session } = setup({ lastSyncAt: 'before' });
	fake.onFeed = revoked;
	await session.sync({ quiet: true });
	assert.deepEqual(fake.state, { ...emptyState(), lastSyncAt: 'before' });
	assert.ok(session.disconnected);
	assert.deepEqual(fake.said, [['this graph was disconnected. Pair it again in the plugin settings to keep syncing.', 'warning']]);
	await session.sync({ quiet: true });
	assert.equal(fake.said.length, 1);
	await session.sync({ quiet: false });
	assert.deepEqual(fake.said.at(-1), ['connect this graph to your ReadMeliora account in the plugin settings first. An account is free.', 'warning']);
	assert.equal(fake.asked.length, 1);

	fake.onFeed = async () => {};
	Object.assign(fake.state, newPairing('other', 'vault'));
	session.paired();
	assert.ok(!session.disconnected);
	await settle();
	assert.deepEqual(fake.said.at(-1), synced);
});

test('pairing again during a run leaves the new pairing’s state alone', async () => {
	// Whether the old run would have finished, or met the old key's refusal.
	for (const fail of [async () => {}, revoked]) {
		const { fake, session } = setup();
		const held = gate();
		fake.onFeed = () => held.shut.then(fake.asked.length === 1 ? fail : undefined);
		const first = session.sync({ quiet: false });
		await settle();
		fake.state = newPairing('other', 'new');
		held.open();
		await first;
		assert.deepEqual(fake.state, newPairing('other', 'new'));
		assert.deepEqual(fake.said, []);
		assert.ok(!session.disconnected);
	}
});

test('“Resync all” starts over, and stays started over when it is interrupted', async () => {
	const failed = [{ key: 'item:b', tries: 1, triedAt: '2026-10-01T00:00:00.000Z' }];
	const { fake, session } = setup({ failed });
	fake.onFeed = async () => {
		throw new ApiError('Offline.', 0);
	};
	await session.sync({ quiet: false, resync: true });
	assert.deepEqual(fake.asked, ['']);
	assert.deepEqual([fake.state.cursor, fake.state.failed], ['', []]);
	assert.deepEqual(fake.said, [['sync failed. Offline.', 'error']]);
});

test('a quiet sync speaks up only about new notes and new failures', async () => {
	const { fake, session } = setup();
	await session.sync({ quiet: true });
	assert.deepEqual([fake.said, fake.progress], [[synced], []]);
	await session.sync({ quiet: true });
	assert.equal(fake.said.length, 1);
	await session.sync({ quiet: false });
	assert.deepEqual(fake.said.at(-1), ['up to date.', 'success']);

	fake.said.length = 0;
	fake.onWrite = () => {
		throw new Error('Disk full.');
	};
	const failure: [string, string] = ['1 note could not be written and will be tried again. Disk full.', 'warning'];
	await session.sync({ quiet: true });
	assert.deepEqual(fake.said, [failure]);
	await session.sync({ quiet: true });
	assert.equal(fake.said.length, 1);
	await session.sync({ quiet: false });
	assert.deepEqual(fake.said.slice(1), [failure, ['up to date.', 'success']]);

	fake.said.length = 0;
	fake.onFeed = async () => {
		throw new ApiError('Offline.', 0);
	};
	await session.sync({ quiet: true });
	assert.deepEqual(fake.said, []);
});

test('resyncing one note leaves the cursor and the last sync time alone', async () => {
	const { fake, session } = setup({ lastSyncAt: 'before' });
	await session.sync({ quiet: false, resync: true, only: 'item:a' });
	assert.deepEqual([fake.state.cursor, fake.state.lastSyncAt, fake.asked, fake.daily], ['c0', 'before', [], []]);
	assert.deepEqual(fake.said, [['page resynced.', 'success']]);
	await session.sync({ quiet: false, resync: true, only: 'item:gone' });
	assert.deepEqual(fake.said.at(-1), ['there is nothing to resync this page with.', 'success']);
});

test('a graph switch during a run stops it, keeping the pairing, and the graph now open follows', async () => {
	const { fake, session } = setup();
	fake.onWrite = () => {
		fake.onWrite = () => {};
		session.soon(true);
		throw new StopSync('The graph was changed during the sync.');
	};
	await session.sync({ quiet: false });
	assert.deepEqual(fake.said, [['sync stopped. The graph was changed during the sync.', 'error']]);
	assert.deepEqual([fake.state.deviceKey, fake.state.cursor, fake.state.lastSyncAt], ['key', 'c0', '']);
	await settle();
	assert.deepEqual([fake.asked, fake.running], [['c0', 'c0'], 0]);
	assert.deepEqual(fake.said.at(-1), synced);
});

test('a daily line that cannot be written does not fail the sync', async () => {
	const { fake, session } = setup();
	fake.onDaily = async () => {
		throw new Error('No journal.');
	};
	await session.sync({ quiet: false });
	assert.deepEqual(fake.said, [synced]);
	assert.ok(fake.state.lastSyncAt);

	const written = setup();
	await written.session.sync({ quiet: true });
	assert.deepEqual(written.fake.daily, ['Synced 1 highlight from ReadMeliora: [[item:a]]']);
});

test('the stored state reads back, whatever is held beside it', () => {
	const state = paired({
		lastSyncAt: 'then',
		pendingText: [{ key: 'item:a', version: 'v', failures: 1, highlighted: true }],
		texts: [{ key: 'item:b', version: 'v', etag: 'v' }],
		failed: [{ key: 'item:c', tries: 1, triedAt: 'then' }]
	});
	const stored = JSON.parse(JSON.stringify(packState({ ...state, server: 's' }))) as unknown;
	assert.deepEqual(readState(stored), state);
});
