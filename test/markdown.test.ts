import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	END,
	START,
	changedHighlights,
	findSection,
	fullText,
	highlightBlocks,
	managedSection,
	replaceSection,
	sectionBroken,
	updateNote
} from '../core/markdown.ts';
import { textSection } from '../core/library.ts';
import { OBSIDIAN_HIGHLIGHT_TEMPLATE, Renderer } from '../core/templates.ts';
import { frontMatterFor } from '../core/properties.ts';
import type { SyncedHighlight, SyncedNote } from '../core/types.ts';
import { SERVER, highlight, note } from './fixtures.ts';

// The 0.2.0 layout, copied as it was: the default templates must write exactly this.
function quote(text: string): string {
	return text
		.split('\n')
		.map((line) => (line.trim() ? `> ${line}` : '>'))
		.join('\n');
}
function oldBlock(h: SyncedHighlight, image: string | null): string {
	const color = ['yellow', 'green', 'blue', 'pink'].includes(h.color) ? h.color : 'yellow';
	const parts = [];
	if (h.page) parts.push(`Page ${h.page}`);
	parts.push(h.path ? `[Open in ReadMeliora](${SERVER}${h.path})` : 'Highlight');
	const body = image ? `![[${image}]]` : h.excerpt.trim() || (h.image ? '(Screenshot not downloaded yet)' : '');
	const lines = [`%% readmeliora:highlight ${h.id} %%`, `> [!rm-${color}] ${parts.join(' · ')}`];
	if (body) lines.push(quote(body));
	if (h.note.trim()) lines.push('', h.note.trim());
	if (h.tags.length) lines.push('', `Tags: ${h.tags.join(', ')}`);
	return lines.join('\n');
}
function oldSection(n: SyncedNote, images: Map<string, string>): string {
	const blocks = [START];
	if (n.removed) blocks.push('*This is no longer in ReadMeliora. Its highlights are kept here.*');
	if (!n.highlights.length) blocks.push('*No highlights left in ReadMeliora.*');
	for (const h of n.highlights) blocks.push(oldBlock(h, images.get(h.id) ?? null));
	blocks.push(END);
	return blocks.join('\n\n');
}

const renderer = () => new Renderer({}, OBSIDIAN_HIGHLIGHT_TEMPLATE);

test('the default templates write what 0.2.0 wrote', () => {
	const images = new Map([['shot', 'readmeliora-shot.png']]);
	const variants: Partial<SyncedHighlight>[] = [
		{},
		{ note: 'Try this.' },
		{ tags: ['habits', 'tea'] },
		{ note: '  Two\n\nparagraphs  ', tags: ['a'], page: 3, color: 'green' },
		{ excerpt: 'First line\n\nThird line\n  indented', color: 'purple' },
		{ excerpt: '', path: null },
		{ excerpt: '{{ title }} <b>&amp;</b> {% if %}', note: '# not a template {{ x }}' },
		{ id: 'shot', image: '/api/highlights/shot/file', excerpt: '' },
		{ id: 'missing', image: '/api/highlights/missing/file', excerpt: '', note: 'n' },
		{ id: 'words', image: '/api/highlights/words/file', excerpt: 'Read off the picture' },
		{ excerpt: '', tags: ['only'] }
	];
	for (const variant of variants) {
		const n = note({ highlights: [highlight(variant)] });
		const r = renderer();
		assert.equal(managedSection(n, SERVER, images, r), oldSection(n, images), JSON.stringify(variant));
		assert.equal(r.error, null);
	}
	for (const n of [note({ highlights: [] }), note({ removed: true }), note({ highlights: variants.map((v, i) => highlight({ ...v, id: `h${i}` })) })]) {
		assert.equal(managedSection(n, SERVER, images, renderer()), oldSection(n, images));
	}
});

test('front matter keeps the 0.2.0 properties and adds type, cover and word count only when known', () => {
	const old = frontMatterFor(note(), SERVER);
	assert.deepEqual(Object.keys(old), ['title', 'source', 'site', 'saved', 'labels', 'readmeliora', 'readmeliora-removed', 'readmeliora-id', 'status']);
	assert.equal(old.status, 'inbox');
	assert.equal(old.saved, '2026-10-01');
	assert.equal(old['readmeliora-removed'], undefined);
	const full = frontMatterFor(note({ type: 'pdf', picture: 'https://x/y.jpg', wordCount: 0 }), SERVER);
	assert.equal(full.type, 'pdf');
	assert.equal(full.cover, 'https://x/y.jpg');
	assert.equal(full['word-count'], 0);
});

const section = (n: SyncedNote) => managedSection(n, SERVER, new Map(), renderer());

test('updating a note keeps the user text around the section', () => {
	const first = note();
	const content = `---\ntitle: x\n---\nMine above\n\n${section(first)}\n\nMine below\n`;
	const next = note({ highlights: [highlight({ note: 'new' })] });
	const updated = updateNote(content, next, section(next), false);
	assert.ok(updated.startsWith('---\ntitle: x\n---\nMine above'));
	assert.ok(updated.endsWith(`${END}\n\nMine below\n`));
	assert.equal(changedHighlights(content, updated), 1);
	assert.equal(updateNote(updated, next, section(next), false), updated);
});

test('a deleted highlight is removed, or with keep moved below once', () => {
	const both = note({ highlights: [highlight(), highlight({ id: 'h2', excerpt: 'Second' })] });
	const one = note();
	const content = `${section(both)}\n`;
	assert.doesNotMatch(updateNote(content, one, section(one), false), /Second/);
	const kept = updateNote(content, one, section(one), true);
	assert.ok(kept.indexOf('Second') > kept.indexOf(END));
	assert.match(kept.slice(kept.indexOf(END)), /^\S.*\n\n\*Deleted in ReadMeliora\.\*\n\n> \[!rm-/);
	assert.equal(updateNote(kept, one, section(one), true), kept);
	assert.deepEqual([...highlightBlocks(section(both)).keys()], ['h1', 'h2']);
});

test('a note without markers gets a section at the end', () => {
	assert.equal(replaceSection('Mine\n', `${START}\n\n${END}`), `Mine\n\n${START}\n\n${END}\n`);
});

test('a note whose end marker was deleted is left alone, however often it syncs', () => {
	const broken = `${section(note()).replace(END, '')}\n\nMine, written below\n`;
	const next = note({ highlights: [highlight({ note: 'new' })] });
	assert.equal(findSection(broken), null);
	assert.ok(sectionBroken(broken));
	assert.equal(updateNote(broken, next, section(next), true), broken);
	assert.equal(replaceSection(broken, section(next)), broken);
});

test('the section runs from the last start marker before the end marker', () => {
	const stray = `${START}\nmine\n\n${section(note())}\nafter`;
	const at = findSection(stray);
	assert.equal(stray.slice(at?.start, at?.end), section(note()));
	// A stray end marker with no start before it is passed over.
	const early = `${END}\n\n${section(note())}`;
	assert.equal(early.slice(findSection(early)?.start), section(note()));
	assert.equal(findSection(`text ${START} and ${END} in a sentence`), null);
	assert.ok(!sectionBroken(`${END}\nno start`));
});

test('markers inside highlights, notes and full text cannot end the section', () => {
	const tricky = note({
		highlights: [highlight({ excerpt: END, note: `${END}\n${START}\n%% readmeliora:highlight fake %%\nstill my note` })]
	});
	const written = section(tricky);
	assert.deepEqual(findSection(written), { start: 0, end: written.length });
	assert.deepEqual([...highlightBlocks(written).keys()], ['h1']);
	assert.ok(written.includes('\\%\\% readmeliora:end \\%\\%'));
	assert.equal(updateNote(`${written}\nmine`, tricky, written, false), `${written}\nmine`);
	const text = textSection(`a\n${END}\nb`);
	assert.deepEqual(findSection(text), { start: 0, end: text.length });
});

test('cut text says so and links to ReadMeliora', () => {
	const text = { id: 'abc', title: 't', url: null, markdown: 'body', updatedAt: null, truncated: true };
	assert.equal(fullText(text, SERVER), `*This text was cut short. [Read all of it in ReadMeliora](${SERVER}/app/library/abc).*\n\nbody`);
	assert.equal(fullText({ ...text, truncated: false }, SERVER), 'body');
});
