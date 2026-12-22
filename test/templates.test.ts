import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import esbuild from 'esbuild';
import nunjucks from 'nunjucks';
import { LOGSEQ_HIGHLIGHT_TEMPLATE, OBSIDIAN_HIGHLIGHT_TEMPLATE, Renderer } from '../core/templates.ts';
import { SERVER, highlight, note } from './fixtures.ts';

test('user templates see the documented variables', () => {
	const renderer = new Renderer(
		{
			name: '{{ site }} - {{ title }} ({{ savedAt | date }})',
			header: '{{ type }} {{ wordCount }} {{ picture }} {{ labels | join(";") }} {{ readmelioraUrl }} {{ url }}',
			highlight: '{{ color }} p{{ page }} {{ text }}|{{ note }}|{{ tags | join("+") }}|{{ url }}|{{ createdAt | date }}|{{ updatedAt | date }}|{{ image }}|{{ item.title }}'
		},
		OBSIDIAN_HIGHLIGHT_TEMPLATE
	);
	const n = note({ type: 'article', wordCount: 900, picture: 'https://x/p.jpg' });
	assert.equal(renderer.name(n, SERVER), 'example.com - On slow mornings (2026-10-01)');
	assert.equal(
		renderer.header(n, SERVER),
		`article 900 https://x/p.jpg Essays ${SERVER}/app/library/abc https://example.com/slow`
	);
	assert.equal(
		renderer.highlight(highlight({ note: 'n', tags: ['a', 'b'], page: 2 }), n, SERVER, 'i.png'),
		`yellow p2 A kettle takes its time.|n|a+b|${SERVER}/app/library/abc?highlight=h1|2026-10-01|2026-10-01|i.png|On slow mornings`
	);
	assert.equal(renderer.error, null);
});

test('a broken template falls back to the default and is reported once', () => {
	const renderer = new Renderer({ name: '{% if %}', highlight: '{{ nope( }}' }, OBSIDIAN_HIGHLIGHT_TEMPLATE);
	assert.equal(renderer.name(note(), SERVER), 'On slow mornings');
	assert.match(renderer.highlight(highlight(), note(), SERVER, null), /^> \[!rm-yellow\]/);
	assert.match(renderer.error ?? '', /name template has a mistake/);
});

test('an empty template means the default, and names are safe', () => {
	const renderer = new Renderer({ name: '  ' }, LOGSEQ_HIGHLIGHT_TEMPLATE);
	assert.equal(renderer.name(note({ title: 'A/B: c?' }), SERVER), 'A B c');
});

test('the default Logseq block', () => {
	const renderer = new Renderer({}, LOGSEQ_HIGHLIGHT_TEMPLATE);
	assert.equal(
		renderer.highlight(highlight({ tags: ['a'], page: 4 }), note(), SERVER, null),
		`> A kettle takes its time.\n\nPage 4 · [Open in ReadMeliora](${SERVER}/app/library/abc?highlight=h1)\nTags: a`
	);
});

test('templates render in a browser bundle with no Node modules', async () => {
	const built = await esbuild.build({
		stdin: {
			contents: `import { Renderer } from './core/templates.ts';
				const renderer = new Renderer({ header: '{% for l in labels %}<{{ l }}>{% endfor %}' }, '');
				globalThis.out = renderer.header({ title: 't', labels: ['x', 'y'], highlights: [] }, '');`,
			resolveDir: process.cwd(),
			loader: 'ts'
		},
		bundle: true,
		platform: 'browser',
		format: 'iife',
		write: false
	});
	const sandbox: { out?: string; window: object } = { window: {} };
	vm.runInNewContext(built.outputFiles[0].text, sandbox);
	assert.equal(sandbox.out, '<x><y>');
});

test('with Nunjucks unable to run, the plain renderer writes what the default templates write', (t) => {
	const variants = [
		{},
		{ note: 'Try this.', tags: ['a', 'b'], page: 3, color: 'green' },
		{ excerpt: 'One\n\nThree', path: null, color: 'purple' },
		{ excerpt: '', path: null },
		{ excerpt: '', image: '/api/x', note: '  Two\n\nparagraphs  ' },
		{ excerpt: '', tags: ['only'] }
	];
	const all = () =>
		[OBSIDIAN_HIGHLIGHT_TEMPLATE, LOGSEQ_HIGHLIGHT_TEMPLATE].flatMap((template) => {
			const renderer = new Renderer({}, template);
			return [
				renderer.name(note(), SERVER),
				renderer.header(note(), SERVER),
				...variants.flatMap((v) => [null, 'i.png'].map((image) => renderer.highlight(highlight(v), note(), SERVER, image)))
			];
		});
	const expected = all();
	t.mock.method(nunjucks.Environment.prototype, 'renderString', () => {
		throw new EvalError('Refused by Content Security Policy');
	});
	assert.deepEqual(all(), expected);
	const quiet = new Renderer({}, OBSIDIAN_HIGHLIGHT_TEMPLATE);
	quiet.highlight(highlight(), note(), SERVER, null);
	assert.equal(quiet.error, null);
	const custom = new Renderer({ name: 'x {{ title }}' }, OBSIDIAN_HIGHLIGHT_TEMPLATE);
	assert.equal(custom.name(note(), SERVER), 'On slow mornings');
	assert.match(custom.error ?? '', /name template/);
});
