// The default Highlight Block as Logseq's own parser reads it.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { desiredPage, joinBlock, libraryProperties, planPage, planPlaceholder } from '../core/logseq.ts';
import { placeholder } from '../core/library.ts';
import { LOGSEQ_HIGHLIGHT_TEMPLATE, Renderer } from '../core/templates.ts';
import { SERVER, highlight, note } from './fixtures.ts';

const { Mldoc } = createRequire(import.meta.url)('mldoc') as { Mldoc: { parseJson(text: string, config: string): string } };

const CONFIG = JSON.stringify({
	toc: false,
	parse_outline_only: false,
	heading_number: false,
	keep_line_break: true,
	format: 'Markdown',
	heading_to_list: false,
	exporting_keep_properties: false,
	inline_type_with_pos: false,
	export_md_indent_style: 'dashes',
	export_md_remove_options: [],
	hiccup_in_block: true
});

/** A block as the graph's file holds it, parsed: the kinds of its parts after the bullet, and the whole. */
function parse(content: string): { kinds: string[]; parts: unknown[] } {
	const tree = JSON.parse(Mldoc.parseJson(`- ${content.split('\n').join('\n  ')}`, CONFIG)) as [[unknown, unknown]];
	const parts = tree.map(([part]) => part).slice(1);
	return { kinds: parts.map((part) => (part as [string])[0]), parts };
}

const insert = (excerpt: string) => {
	const n = note({ highlights: [highlight({ excerpt, note: 'A thought\n\nand another', tags: ['slow', 'tea'], page: 4 })] });
	const operations = planPage([], desiredPage(n, SERVER, new Renderer({}, LOGSEQ_HIGHLIGHT_TEMPLATE)), 'remove');
	const [operation] = operations;
	assert.ok(operation.type === 'insert' && operation.note);
	return operation;
};

test('Logseq reads the properties, then a quote of the highlight alone, then the link', () => {
	const operation = insert('First line\nsecond line\n\nAnother paragraph');
	const block = parse(operation.content);
	assert.deepEqual(block.kinds, ['Property_Drawer', 'Quote', 'Paragraph']);
	const [drawer, quote, link] = block.parts.map((part) => JSON.stringify(part));
	assert.match(drawer, /readmeliora-highlight.*h1.*background-color.*yellow/);
	assert.match(quote, /First line.*second line.*Another paragraph/);
	assert.doesNotMatch(quote, /Open in ReadMeliora|Page 4|Tags|readmeliora|background/);
	assert.match(link, /Page 4.*Open in ReadMeliora.*Tags: slow, tea/);

	const child = parse(operation.note ?? '');
	assert.equal(child.kinds[0], 'Property_Drawer');
	assert.match(JSON.stringify(child.parts[0]), /readmeliora-note/);
});

test('an unclosed code fence does not swallow the properties', () => {
	const n = note({ highlights: [highlight({ note: '```\nunclosed' })] });
	const [operation] = planPage([], desiredPage(n, SERVER, new Renderer({}, LOGSEQ_HIGHLIGHT_TEMPLATE)), 'remove');
	assert.ok(operation.type === 'insert');
	assert.equal(parse(operation.note ?? '').kinds[0], 'Property_Drawer');
});

test('Logseq reads a Library Page’s properties and its placeholder’s', () => {
	const page = parse(joinBlock('', libraryProperties(note(), SERVER)));
	assert.deepEqual(page.kinds, ['Property_Drawer']);
	assert.match(JSON.stringify(page.parts[0]), /readmeliora-text-id.*status.*inbox/);
	for (const textPath of ['/api/x', null]) {
		const block = parse(planPlaceholder([], placeholder(note({ textPath }), SERVER).body).add ?? '');
		assert.deepEqual(block.kinds, ['Property_Drawer', 'Paragraph']);
	}
});
