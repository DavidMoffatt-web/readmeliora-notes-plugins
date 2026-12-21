import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, createClient, type HttpRequest, type HttpResponse } from '../core/client.ts';
import { labelList, matchesFilter } from '../core/filters.ts';
import { formatJournalDate, journalDay } from '../core/journal.ts';
import { cleanFolder, fileNameFor, folderFor, freeName } from '../core/naming.ts';
import { parseSyncPage } from '../core/parse.ts';
import { cleanServer } from '../core/settings.ts';
import { dailyLine, summary } from '../core/summary.ts';
import { highlight, note } from './fixtures.ts';

test('file names', () => {
	assert.equal(fileNameFor('..[A] #1: b|c'), 'A 1 b c');
	assert.equal(fileNameFor('???'), 'Untitled');
	assert.equal(fileNameFor('x'.repeat(200)).length, 100);
});

test('folders', () => {
	assert.equal(cleanFolder('/Reading//Notes/'), 'Reading/Notes');
	assert.equal(cleanFolder(' / '), 'ReadMeliora');
	assert.equal(cleanFolder('../x'), 'x');
	const types = { article: 'Articles', pdf: 'PDFs', book: 'Books', video: 'Videos', email: 'Emails', other: 'Other' } as const;
	for (const [type, folder] of Object.entries(types)) {
		assert.equal(folderFor(note({ type: type as keyof typeof types }), 'R', true), `R/${folder}`);
	}
	assert.equal(folderFor(note({ kind: 'page', type: null }), 'R', true), 'R/Web pages');
	assert.equal(folderFor(note({ type: null }), 'R', true), 'R');
	assert.equal(folderFor(note({ type: 'pdf' }), 'R', false), 'R');
});

test('a taken name gets a number', async () => {
	const taken = new Set(['a', 'a 2']);
	assert.equal(await freeName('a', (name) => taken.has(name)), 'a 3');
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
	assert.equal(feed.requests[0].headers.authorization, 'Bearer key');
});

test('client errors carry the status and message, and the key stays on the server', async () => {
	const refused = createClient(fakeHttp({ status: 401, json: { message: 'Pair again.' } }).http, 'https://s', 'k');
	await assert.rejects(refused.labels(), (cause) => cause instanceof ApiError && cause.status === 401 && cause.message === 'Pair again.');
	const offline = createClient(async () => Promise.reject(new Error('x')), 'https://s');
	await assert.rejects(offline.highlights(''), (cause) => cause instanceof ApiError && cause.status === 0);
	await assert.rejects(refused.download('@evil.example/x'), /not on ReadMeliora/);
	assert.equal(cleanServer(' https://x// '), 'https://x');
});

test('the daily line', () => {
	const result = { created: 1, updated: 1, highlights: 2, links: ['A', 'B', 'A'], found: true };
	assert.equal(dailyLine(result), 'Synced 2 highlights from ReadMeliora: [[A]], [[B]]');
	assert.equal(dailyLine({ ...result, highlights: 0, links: ['A'] }), 'Synced changes from ReadMeliora: [[A]]');
	assert.equal(dailyLine({ ...result, links: [] }), null);
	assert.equal(summary(result), '1 new note, 1 updated.');
});

test('journal dates', () => {
	const date = new Date(2026, 11, 21);
	assert.equal(journalDay(date), 20261221);
	assert.equal(formatJournalDate(date, 'MMM do, yyyy'), 'Dec 21st, 2026');
	assert.equal(formatJournalDate(date, 'yyyy-MM-dd EEEE'), '2026-12-21 Monday');
	assert.equal(formatJournalDate(new Date(2026, 0, 12), 'do MMMM'), '12th January');
});
