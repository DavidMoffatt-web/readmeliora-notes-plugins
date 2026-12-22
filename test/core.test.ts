import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, TIMEOUT_MS, createClient, type HttpRequest, type HttpResponse } from '../core/client.ts';
import { labelList, matchesFilter } from '../core/filters.ts';
import { formatJournalDate, journalDay } from '../core/journal.ts';
import { cleanFolder, fileNameFor, placeName } from '../core/naming.ts';
import { parseSyncPage } from '../core/parse.ts';
import { cleanServer, packPendingText, packTexts, pairingPage, readPendingText, readTexts, templateSetting } from '../core/settings.ts';
import { waitFor } from '../core/ready.ts';
import { readSettings, storedSettings } from '../obsidian/settings.ts';
import { dailyLine, failureLine, summary } from '../core/summary.ts';
import { highlight, note } from './fixtures.ts';

test('file names', () => {
	assert.equal(fileNameFor('..[A] #1: b|c'), 'A 1 b c');
	assert.equal(fileNameFor('???'), 'Untitled');
	assert.equal(fileNameFor('x'.repeat(200)).length, 100);
	// Three bytes each: the byte limit comes first.
	assert.equal(fileNameFor('\u6f22'.repeat(100)), '\u6f22'.repeat(60));
	// Four bytes and two UTF-16 units each, and never cut in half.
	assert.equal(fileNameFor(`a${'\u{1F600}'.repeat(100)}`), `a${'\u{1F600}'.repeat(44)}`);
	assert.equal(fileNameFor('a\u0000b\u007fc\u0085d\te'), 'a b c d e');
});

test('folders', () => {
	assert.equal(cleanFolder('/Reading//Notes/'), 'Reading/Notes');
	assert.equal(cleanFolder(' / '), 'ReadMeliora');
	assert.equal(cleanFolder('../x'), 'x');
});

test('a taken name gets a number, and the note already there is adopted', async () => {
	const taken = new Set(['a', 'a 2']);
	assert.deepEqual(await placeName('a', (name) => (taken.has(name) ? 'taken' : 'free')), { name: 'a 3', adopt: false });
	assert.deepEqual(await placeName('a', (name) => (name === 'a' ? 'taken' : 'same')), { name: 'a 2', adopt: true });
});

test('waiting ends when already ready, on the event, or after the time limit', async () => {
	await waitFor(() => true, () => assert.fail('should not listen'), 10_000);
	let unsubscribed = 0;
	await waitFor(() => false, (done) => {
		setTimeout(done, 1);
		return () => (unsubscribed += 1);
	}, 10_000);
	await waitFor(() => false, () => () => (unsubscribed += 1), 1);
	assert.equal(unsubscribed, 2);
});

test('highlight notes are on by default, the rest off', () => {
	const fresh = readSettings(null);
	assert.deepEqual([fresh.highlights, fresh.fullText, fresh.allItems, fresh.scope], [true, false, false, '']);
	assert.equal(readSettings({ highlights: false }).highlights, false);
});

test('the per-Item state is stored compactly and reads back the same', () => {
	const pendingText = [
		{ key: 'item:a', version: '"v"', failures: 2, highlighted: true },
		{ key: 'item:b', version: null, failures: 0, highlighted: false }
	];
	const texts = [
		{ key: 'item:a', version: '"v"', etag: '"v"' },
		{ key: 'item:b', version: '', etag: '"e"' },
		{ key: 'item:c', version: 'v', etag: '' }
	];
	assert.deepEqual(packPendingText(pendingText), [['a', '"v"', 2, 1], ['b', '', 0, 0]]);
	assert.deepEqual(packTexts(texts), [['a', '"v"'], ['b', '', '"e"'], ['c', 'v', '']]);
	const stored: unknown = JSON.parse(JSON.stringify(storedSettings({ ...readSettings(null), pendingText, texts, scope: 'highlights' })));
	const back = readSettings(stored);
	assert.deepEqual([back.pendingText, back.texts, back.scope], [pendingText, texts, 'highlights']);
	assert.deepEqual([readPendingText([{ key: 'item:a' }]), readTexts('junk')], [[], []]);
});

test('stored settings are checked field by field', () => {
	const settings = readSettings({
		server: 7,
		deviceKey: ['x'],
		folder: null,
		syncMinutes: 7,
		deletedHighlights: 'nuke',
		labelFilter: ['a', 3],
		onlyWithNotes: 'yes',
		pendingText: [['k', '', 2], [''], 4],
		texts: 'junk',
		failed: [{ key: 'k', tries: 2, triedAt: 't' }, null],
		cursor: {}
	});
	assert.equal(settings.server, 'https://readmeliora.com');
	assert.deepEqual([settings.deviceKey, settings.folder, settings.cursor], ['', 'ReadMeliora', '']);
	assert.deepEqual([settings.syncMinutes, settings.deletedHighlights, settings.onlyWithNotes], [30, 'remove', false]);
	assert.deepEqual(settings.labelFilter, ['a']);
	assert.deepEqual(settings.pendingText, [{ key: 'item:k', version: null, failures: 2, highlighted: false }]);
	assert.deepEqual([settings.texts, settings.failed], [[], [{ key: 'k', tries: 2, triedAt: 't' }]]);
	assert.deepEqual(readPendingText(undefined), []);
});

test('a template stored as the default’s text goes back to empty', () => {
	assert.equal(templateSetting('{{ title }}', '{{ title }}'), '');
	assert.equal(templateSetting('mine', '{{ title }}'), 'mine');
	assert.equal(templateSetting(3, 'x'), '');
	assert.equal(readSettings({ nameTemplate: '{{ title }}' }).nameTemplate, '');
});

test('filters', () => {
	assert.deepEqual(labelList(' a, b ,,'), ['a', 'b']);
	const all = { labels: [], onlyWithNotes: false };
	assert.ok(matchesFilter(note(), all));
	assert.ok(matchesFilter(note(), { labels: ['essays'], onlyWithNotes: false }));
	assert.ok(!matchesFilter(note(), { labels: ['Work'], onlyWithNotes: false }));
	assert.ok(!matchesFilter(note(), { labels: [], onlyWithNotes: true }));
	assert.ok(matchesFilter(note({ highlights: [highlight({ note: 'n' })] }), { labels: [], onlyWithNotes: true }));
});

test('an older server without the new fields, and junk, are read safely', () => {
	const page = parseSyncPage({
		cursor: 'c',
		notes: [
			{ key: 'item:a', title: 'T', highlights: [{ id: 'h', image: 'https://evil.example/x' }, { id: '../x' }, null] },
			{ title: 'no key' },
			{ key: 'item:b', type: 'podcast', picture: 'javascript:x', textPath: '//evil.example', wordCount: '3' }
		]
	});
	assert.equal(page.notes.length, 2);
	assert.equal(page.hasMore, false);
	for (const n of page.notes) assert.deepEqual([n.type, n.picture, n.textPath, n.wordCount], [null, null, null, null]);
	assert.equal(page.notes[0].highlights.length, 1);
	assert.equal(page.notes[0].highlights[0].image, null);
	assert.throws(() => parseSyncPage({ notes: [] }), /does not understand/);
});

function fakeHttp(answer: Partial<HttpResponse>) {
	const requests: HttpRequest[] = [];
	const http = async (request: HttpRequest): Promise<HttpResponse> => {
		requests.push(request);
		return { status: 200, json: {}, arrayBuffer: new ArrayBuffer(0), headers: {}, ...answer };
	};
	return { http, requests };
}

test('the client pairs without a key and sends it afterwards', async () => {
	const paired = fakeHttp({ json: { deviceKey: 'k', device: { id: '1', name: 'Graph', model: 'logseq' } } });
	const result = await createClient(paired.http, 'https://s').pair('CODE', 'Graph', 'logseq');
	assert.equal(result.deviceKey, 'k');
	assert.equal(paired.requests[0].url, 'https://s/api/devices/pair');
	assert.equal(paired.requests[0].headers.authorization, undefined);
	assert.deepEqual(JSON.parse(paired.requests[0].body ?? ''), { code: 'CODE', name: 'Graph', model: 'logseq' });

	const feed = fakeHttp({ json: { cursor: 'n', notes: [] } });
	await createClient(feed.http, 'https://s', 'key').highlights('a b');
	assert.equal(feed.requests[0].url, 'https://s/api/sync/highlights?cursor=a%20b');
	await createClient(feed.http, 'https://s', 'key').highlights('a b', true);
	await createClient(feed.http, 'https://s', 'key').highlights('', true);
	assert.deepEqual(feed.requests.slice(1).map((r) => r.url), [
		'https://s/api/sync/highlights?items=all&cursor=a%20b',
		'https://s/api/sync/highlights?items=all'
	]);
	assert.equal(feed.requests[0].headers.authorization, 'Bearer key');
});

test('client errors carry the status and message, and the key stays on the server', async () => {
	const refused = createClient(fakeHttp({ status: 401, json: { message: 'Pair again.' } }).http, 'https://s', 'k');
	await assert.rejects(refused.labels(), (cause) => cause instanceof ApiError && cause.status === 401 && cause.message === 'Pair again.');
	const offline = createClient(async () => Promise.reject(new Error('x')), 'https://s');
	await assert.rejects(offline.highlights(''), (cause) => cause instanceof ApiError && cause.status === 0);
	await assert.rejects(refused.download('@evil.example/x'), /not on ReadMeliora/);
	assert.equal(cleanServer(' https://x// '), 'https://x');
	assert.equal(pairingPage(cleanServer('https://x/'), 'logseq'), 'https://x/app/settings/devices?pair=logseq');
});

const result = { off: false, created: 1, updated: 1, highlights: 2, links: ['A', 'B', 'A'], found: true, failed: 0, newFailures: 0, failure: '', waiting: 0 };

test('the daily line and the summary', () => {
	assert.equal(failureLine(result), null);
	assert.equal(failureLine({ ...result, failed: 1, failure: 'Why.' }), '1 note could not be written and will be tried again. Why.');
	assert.equal(dailyLine(result), 'Synced 2 highlights from ReadMeliora: [[A]], [[B]]');
	assert.equal(dailyLine({ ...result, highlights: 0, links: ['A'] }), 'Synced changes from ReadMeliora: [[A]]');
	assert.equal(dailyLine({ ...result, links: [] }), null);
	assert.equal(summary(result), '1 new note, 1 updated.');
	assert.equal(summary({ ...result, created: 0, updated: 0, waiting: 7 }), 'up to date. 7 texts are still to come.');
	assert.equal(summary({ ...result, waiting: 1 }), '1 new note, 1 updated. 1 text is still to come.');
	assert.match(summary({ ...result, off: true }), /turn on Highlights/);
});

test('the daily line has at most 20 links', () => {
	const links = Array.from({ length: 23 }, (_, i) => `N${i}`);
	const line = dailyLine({ ...result, links }) ?? '';
	assert.equal(line.match(/\[\[/g)?.length, 20);
	assert.match(line, /\[\[N19\]\] and 3 more$/);
	assert.doesNotMatch(dailyLine({ ...result, links: links.slice(0, 20) }) ?? '', /more/);
});

test('journal dates', () => {
	const date = new Date(2026, 11, 21);
	assert.equal(journalDay(date), 20261221);
	assert.equal(formatJournalDate(date, 'MMM do, yyyy'), 'Dec 21st, 2026');
	assert.equal(formatJournalDate(date, 'yyyy-MM-dd EEEE'), '2026-12-21 Monday');
	assert.equal(formatJournalDate(new Date(2026, 0, 12), 'do MMMM'), '12th January');
});

test('unchanged text is asked for by ETag, and a refused header is retried without it', async () => {
	const unchanged = fakeHttp({ status: 304, json: undefined });
	assert.equal(await createClient(unchanged.http, 'https://s', 'k').itemText('/api/t', '"v1"'), null);
	assert.equal(unchanged.requests[0].headers['if-none-match'], '"v1"');

	const body = { id: 'i', title: 't', markdown: 'm', truncated: true };
	const sent: (string | undefined)[] = [];
	const refusing = createClient(async (request) => {
		sent.push(request.headers['if-none-match']);
		if (request.headers['if-none-match']) throw new Error('preflight');
		return { status: 200, json: body, arrayBuffer: new ArrayBuffer(0), headers: { ETag: '"v2"' } };
	}, 'https://s');
	const answer = await refusing.itemText('/api/t', '"v1"');
	assert.deepEqual(sent, ['"v1"', undefined]);
	assert.equal(answer?.etag, '"v2"');
	assert.equal(answer?.text.truncated, true);
	const old = await createClient(fakeHttp({ json: { markdown: 'm' } }).http, 'https://s').itemText('/api/t');
	assert.deepEqual([old?.etag, old?.text.truncated], ['', false]);
});

test('textVersion is read when the server sends it', () => {
	const page = parseSyncPage({ cursor: '', notes: [{ key: 'a', textVersion: '"v"' }, { key: 'b' }] });
	assert.deepEqual(page.notes.map((n) => n.textVersion), ['"v"', null]);
});

test('a request that hangs times out as unreachable', async (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const client = createClient(() => new Promise<never>(() => {}), 'https://x', 'k');
	const call = assert.rejects(client.labels(), (cause) => cause instanceof ApiError && cause.status === 0);
	t.mock.timers.tick(TIMEOUT_MS);
	await call;
});

test('one note is asked for by its key, and only that note is taken', async () => {
	const urls: string[] = [];
	const client = createClient(async (request) => {
		urls.push(request.url);
		return { status: 200, json: { cursor: '', notes: [{ key: 'item:other' }, { key: 'page:a b&c' }] }, arrayBuffer: new ArrayBuffer(0), headers: {} };
	}, 'https://x', 'k');
	assert.equal((await client.note('page:a b&c'))?.key, 'page:a b&c');
	assert.equal(await client.note('item:gone'), null);
	assert.equal(urls[0], 'https://x/api/sync/highlights?note=page%3Aa%20b%26c');
	await client.note('item:x', true);
	assert.equal(urls.at(-1), 'https://x/api/sync/highlights?note=item%3Ax&items=all');
});
