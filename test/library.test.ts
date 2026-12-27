import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	TEXT_WAITING,
	nothingOfTheirs,
	readTextSection,
	replaceTextSection,
	textPathFor,
	textSection,
	withPlaceholder
} from '../core/library.ts';
import { noteStatus } from '../core/markdown.ts';
import { frontMatterFor, libraryFrontMatter } from '../core/properties.ts';
import { SERVER, highlight, note } from './fixtures.ts';

test('status is where the Item is, as ReadMeliora lists it', () => {
	assert.equal(noteStatus(note({ status: 'library', read: false })), 'inbox');
	assert.equal(noteStatus(note({ status: 'library', read: true })), 'library');
	assert.equal(noteStatus(note({ status: 'archive', read: false })), 'archive');
	assert.equal(noteStatus(note({ status: null, read: null })), null);
});

test('a status property is only removed when the Item was deleted', () => {
	const page = note({ kind: 'page', key: 'page:x', status: null, read: null });
	assert.ok(!('status' in frontMatterFor(page, SERVER)));
	assert.ok('status' in frontMatterFor({ ...page, removed: true }, SERVER));
});

test('a deleted Item keeps what its note said about it, but not its link and status', () => {
	const bare = { removed: true, title: 'Untitled', url: null, site: null, savedAt: null, labels: [], path: null, status: null, read: null, type: null, wordCount: null };
	const gone = note({ ...bare, highlights: [] });
	assert.deepEqual(frontMatterFor(gone, SERVER), {
		readmeliora: undefined,
		status: undefined,
		'readmeliora-removed': true,
		'readmeliora-id': 'item:abc'
	});
	// Its Highlights still know its title.
	assert.equal(frontMatterFor({ ...gone, title: 'Slow', highlights: [highlight()] }, SERVER).title, 'Slow');
});

test('a Library Note’s properties carry its own id, and pictures stay where they are', () => {
	const owned = libraryFrontMatter(note({ picture: 'https://site.example/c.jpg' }), SERVER);
	assert.equal(owned['readmeliora-text-id'], 'item:abc');
	assert.ok(!('readmeliora-id' in owned));
	assert.equal(owned.cover, 'https://site.example/c.jpg');
	assert.equal(textPathFor('item:abc'), '/api/sync/items/abc/text');
});

test('the section says what it holds', () => {
	const waiting = withPlaceholder('', note({ textPath: '/api/x' }), SERVER);
	assert.equal(readTextSection(waiting)?.state, 'waiting');
	assert.ok(waiting.includes(TEXT_WAITING));
	assert.equal(withPlaceholder(waiting, note({ textPath: '/api/x' }), SERVER), waiting);
	assert.equal(readTextSection(withPlaceholder(waiting, note(), SERVER))?.state, 'none');
	const filled = replaceTextSection(waiting, textSection('Body'));
	assert.equal(readTextSection(filled)?.state, 'text');
	// Text is never taken back for a placeholder.
	assert.equal(withPlaceholder(filled, note(), SERVER), filled);
	// A full text note from before the marker holds text.
	assert.equal(readTextSection('%% readmeliora:start %%\n\nold\n\n%% readmeliora:end %%')?.state, 'text');
});

test('nothing of the user’s means only the plugin’s properties and section, as written', () => {
	const body = `${textSection('a\nb')}\n`;
	const own = { 'readmeliora-text-id': 'item:a', status: 'inbox', title: 't' };
	assert.ok(nothingOfTheirs(body, own));
	assert.ok(nothingOfTheirs(body.replaceAll('\n', '\r\n'), own));
	assert.ok(nothingOfTheirs('', own));
	assert.ok(!nothingOfTheirs(`${body}mine`, own));
	assert.ok(!nothingOfTheirs(body.replace('a\nb', 'a\nb mine'), own));
	assert.ok(!nothingOfTheirs(body, { ...own, tags: [] }));
	assert.ok(!nothingOfTheirs(body, { ...own, status: 'done' }));
	assert.ok(!nothingOfTheirs('mine', own));
	assert.ok(!nothingOfTheirs('%% readmeliora:start %%\n\nold\n\n%% readmeliora:end %%', own));
});

const ownershipNotes = [
	note({ type: 'pdf', picture: 'https://x/y.jpg', wordCount: 0, read: true }),
	note({ url: null, site: null, savedAt: null, status: null, read: null, labels: [], path: null }),
	note({ status: 'archive' }),
	note({ removed: true, type: 'book', picture: 'https://x/y.jpg', wordCount: 3 }),
	note({ removed: true, highlights: [] })
];

test('every property a Library builder writes counts as the plugin’s', () => {
	for (const item of ownershipNotes) {
		// The link to the Highlight Note is the writer's to add.
		const front = { ...libraryFrontMatter(item, SERVER), highlights: '[[x]]' };
		const set = Object.fromEntries(Object.entries(front).filter(([, value]) => value !== undefined));
		assert.ok(nothingOfTheirs('', set), Object.keys(set).join());
	}
});
