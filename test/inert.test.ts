// Text from web pages is written so that neither notes app runs any of it.
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import type { App } from 'obsidian';
import { ApiError, createClient, type Client, type Http } from '../core/client.ts';
import { inertNote, inertText, inertWriter } from '../core/inert.ts';
import { textPathFor } from '../core/library.ts';
import { safeText, splitBlock, textBlocks, type Block } from '../core/logseq.ts';
import { fileNameFor } from '../core/naming.ts';
import type { App as NotesApp } from '../core/properties.ts';
import { createSession, type SyncHost, type SyncTarget } from '../core/session.ts';
import { newPairing } from '../core/state.ts';
import type { SyncedNote } from '../core/types.ts';
import { readSettings } from '../obsidian/settings.ts';
import type { Settings } from '../logseq/src/settings.ts';
import { fakeGraph } from './fakes/logseq.ts';
import { highlight, note } from './fixtures.ts';

registerHooks({
	resolve(specifier, context, next) {
		if (specifier === 'obsidian') return { url: new URL('./fakes/obsidian.ts', import.meta.url).href, shortCircuit: true };
		if (specifier === '@logseq/libs') return { url: 'data:text/javascript,', shortCircuit: true };
		return next(specifier, context);
	}
});
const { VaultWriter } = await import('../obsidian/vault-sync.ts');
const { GraphWriter } = await import('../logseq/src/graph-writer.ts');
const { fakeVault, getFrontMatterInfo, parseYaml } = await import('./fakes/obsidian.ts');

const APPS: NotesApp[] = ['obsidian', 'logseq'];
const Z = '\u200b';

// What would run, looked for apart from how `core/inert.ts` breaks it.

const SAFE_LANGUAGES = new Set(['', 'js', 'javascript', 'python', 'text', 'ts', 'json']);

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

/** Tags that do more than lay out text or go to the web. */
const liveTags = (html: string) =>
	[...html.matchAll(/<[a-z/!?%][^>]*(?:>|$)/gi)]
		.map(([tag]) => tag)
		.filter(
			(tag) =>
				!/^<\/?(?:a|b|blockquote|br|div|em|h\d|hr|i|img|kbd|li|ol|p|span|strong|table|tbody|td|th|thead|tr|ul)\b/i.test(tag) ||
				/\s(?:on|style)|(?:href|src)\s*=\s*(?!"(?:https?:|#))/i.test(tag)
		);

/** What Logseq's own parser would run in a block, and the names of the properties it reads. */
function parsed(content: string): { runs: string[]; properties: string[] } {
	const runs: string[] = [];
	const properties: string[] = [];
	const walk = (node: unknown): void => {
		if (!Array.isArray(node)) {
			if (node && typeof node === 'object') Object.values(node).forEach(walk);
			return;
		}
		const [kind, value] = node as [unknown, unknown];
		if (kind === 'Src') {
			// Of a fence longer than three, its parser gives the rest of the run as part of the language.
			const language = ((value as { language?: string }).language ?? '').replace(/^[`~]+/, '').trim().toLowerCase();
			if (!SAFE_LANGUAGES.has(language)) runs.push(`code ${language}`);
		}
		if ((kind === 'Inline_Html' || kind === 'Raw_Html') && liveTags(String(value)).length) runs.push(`${kind} ${String(value)}`);
		if (kind === 'Link') {
			const [type, to] = (value as { url: [string, unknown] }).url;
			const scheme = type === 'Complex' ? (to as { protocol: string }).protocol : /^\s*([^/?#]*?)[:&\\]/.exec(String(to))?.[1];
			if (type !== 'Page_ref' && scheme !== undefined && /^[a-z&\\][a-z0-9+.;#&\\-]*$/i.test(scheme) && !/^(?:https?|mailto)$/i.test(scheme)) runs.push(`link ${JSON.stringify(to)}`);
		}
		if (kind === 'Export_Snippet' || kind === 'Custom' || kind === 'Macro' || kind === 'Hiccup' || kind === 'Inline_Hiccup' || kind === 'Drawer') runs.push(kind);
		if (kind === 'Property_Drawer') properties.push(...(value as [string][]).map(([name]) => name));
		node.forEach(walk);
	};
	walk(JSON.parse(Mldoc.parseJson(`- ${content.split('\n').join('\n  ')}`, CONFIG)));
	return { runs, properties };
}

/** The live constructs in a piece of a note. */
function live(app: NotesApp, content: string): string[] {
	const found: string[] = [];
	const look = (what: string, pattern: RegExp) => pattern.test(content) && found.push(what);
	look('templater', /<%/);
	look('raw code', /<(code|pre)\b/i);
	look('inline query', /`[\s>]*\$?=/);
	look('script query', /\$=/);
	look('query that starts a line', /^(?:[\s>]|[-*+] |\d+\. )*=/m);
	look('app link', /\](?:\(|:)[\s>]*<?\s*(?:obsidian|file|data|javascript|&)|obsidian:\/\//i);
	found.push(...liveTags(content));
	for (const [, language] of content.matchAll(/^(?:[\s>]|[-*+] |\d+\. |\[.\] |\[\^\w+\]:|#+ )*(?:`{3,}(?![^\r\n]*`)|~{3,})[ \t]*([^\s]*)/gm)) {
		if (!SAFE_LANGUAGES.has(language.toLowerCase())) found.push(`fence ${language}`);
	}
	if (app === 'logseq') {
		look('macro', /\{\{/);
		look('org block', /^[\s>]*#\+/m);
		look('hiccup', /\[:/);
		look('drawer', /^[\s>]*:[\w-]+:\s*$/m);
		found.push(...parsed(content).runs);
	}
	return found;
}

const BOTH = [
	'<% tp.file.title %>',
	'<%* await tp.system.run() %>',
	'<code class="language-dataviewjs">dv.el()</code>',
	'<PRE><CODE>= this.file</CODE></PRE>',
	'`= this.file.name`',
	'`$= dv.current()`',
	'``` `` $= dv.current() `` ```',
	'`\n$= dv.current()`',
	'> `\n> = this`',
	'```dataviewjs\ndv.el()\n```',
	'```DataviewJS extra words\ndv.el()\n```',
	'> ```dataview\n> LIST\n> ```',
	'> > ```query\n> > x\n> > ```',
	'~~~~tasks\nnot done\n~~~~',
	'- ```mermaid\n  graph\n  ```',
	'12. ```button\n```',
	'- [x] ```templater\n```',
	'[^1]: ```calc\n1\n```',
	'## ```calc\n1\n```',
	'text\r\n```dataview\r\nLIST\r\n```',
	'text\r```dataview\rLIST\r```',
	'```{dataviewjs}\n```',
	'~~~ `dataview\n~~~',
	'```js\n$= dv.current()\n```',
	'~~~\n$= dv.current()\n~~~',
	'~~~\n= this.file.name\n~~~',
	'text\n\n    $= dv.current()',
	'text\n\n\t= this.file.name',
	'- one\n\n      = this.file.name',
	'> ~~~js\n>\n>  = this\n> ~~~',
	'= this.file.name',
	'<iframe src="https://evil.example"></iframe>',
	'<IFRAME\nsrc="https://evil.example">',
	'<img src=x onerror=alert(1)>',
	'<img src="https://example.com/a.png" onerror="alert(1)">',
	'<a href="obsidian://new?file=Home&content=x&overwrite=true">Read on</a>',
	'<td style="position:fixed">x</td>',
	'<script>alert(1)</script>',
	'an open <!-- comment',
	'<obsidian://open?vault=x>',
	'[Read on](obsidian://new?file=Home&overwrite=true)',
	'[Read on]( <obsidian:open?file=Home>)',
	'> [Read on](\n> obsidian:open)',
	'[Read on](&#111;bsidian:open)',
	'[Read on](obsidian\\:open)',
	'![x](file:///etc/passwd)',
	'![x](data:text/html;base64,eA==)',
	'[Read on](javascript:alert(1))',
	'[Read on][x]\n\n[x]: obsidian:open',
	'[x]:\n<obsidian:open>',
	'see obsidian://open?file=Home',
	'.obsidian://open -obsidian://open 1obsidian://open',
	'[Read on](< obsidian:open>)',
	'[Read on](<\tobsidian:open>)',
	'<https://a.example onmouseover=alert(1) style="position:fixed">'
];

const LOGSEQ = [
	'{{query (todo now)}}',
	'{{{renderer :x}}}',
	'@@html: <img src=x onerror=alert(1)>@@',
	'@@@html: <b>x</b>@@',
	'#+BEGIN_QUERY\n{:query []}\n#+END_QUERY',
	'> #+BEGIN_QUERY\n> x\n> #+END_QUERY',
	'## #+BEGIN_QUERY\nx\n#+END_QUERY',
	'[:div "x"]',
	'a [:iframe {:src "x"}] b',
	'text\n:PROPERTIES:\n:id: 1\n:END:',
	'text\n:logbook:\nx\n:end:',
	'TODO ```calc\n1\n```',
	'[#A] ```calc\n1\n```',
	'```calc `\n1\n```',
	'```calc`x\n1\n```',
	'\x1a```calc\n1\n```',
	// Logseq starts a new block partway along a line after these.
	'<div></div>```calc\n1\n```',
	'<!-- a -->#+BEGIN_QUERY\nx\n#+END_QUERY',
	'$$a$$ :PROPERTIES:\n:id: 1\n:END:',
	'\\begin{a}\nb\n\\end{a}```calc\n1\n```'
];

test('every construct is broken, in each app, and breaking it again changes nothing', () => {
	for (const app of APPS) {
		for (const text of app === 'logseq' ? [...BOTH, ...LOGSEQ] : BOTH) {
			const made = inertText(app, text);
			assert.deepEqual(live(app, made), [], `${app}: ${JSON.stringify(text)} became ${JSON.stringify(made)}`);
			assert.equal(inertText(app, made), made, JSON.stringify(text));
		}
	}
});

test('each construct reads as before, but for what is listed', () => {
	assert.equal(inertText('obsidian', '<% x %> <Code> <pre>'), `<${Z}% x %> <${Z}Code> <${Z}pre>`);
	assert.equal(inertText('obsidian', '= x\n  - $= y'), `${Z}= x\n  - $${Z}= y`);
	assert.equal(inertText('obsidian', '<iframe src="https://a.example"></iframe>'), `<${Z}iframe src="https://a.example"><${Z}/iframe>`);
	assert.equal(inertText('obsidian', '[a](obsidian:b) obsidian://c'), `[a]${Z}(obsidian:b) obsidian${Z}://c`);
	// Two values next to each other in a template make no tag either.
	assert.equal(inertText('obsidian', 'a <') + inertText('obsidian', 'iframe>'), `a <${Z}iframe>`);
	assert.equal(inertText('obsidian', '``$= x`` `=y`'), `\`\`$${Z}= x\`\` \`${Z}=y\``);
	assert.equal(inertText('obsidian', '> ```DataviewJS two words\r\n~~~ JS {1}'), '> ```\r\n~~~ JS');
	// Logseq's own constructs are plain text to Obsidian.
	assert.equal(inertText('obsidian', '{{x}} [:a]\n#+BEGIN\n:end:'), '{{x}} [:a]\n#+BEGIN\n:end:');
	assert.equal(inertText('logseq', '{{{x}} [:a]\n> #+BEGIN\n:end:'), `{${Z}{${Z}{x}} [${Z}:a]\n> #${Z}+BEGIN\n${Z}:end:`);
	// Inline code at the start of a line keeps its words.
	assert.equal(inertText('obsidian', '```a``` b'), '```a``` b');
	assert.equal(inertText('logseq', '```a``` b'), `${Z}\`\`\`a${Z}\`\`\` b`);
});

const ARTICLE = `## A heading

Some *text* with a [link](https://example.com/a?b=1&c=2) and \`inline code\` = fine.

- one
- two {braces} <b>bold</b> a < b

1. first
2. second

| a | b |
| --- | --- |
| \`x\` | 2 |

\`\`\`js
const a = { b: 1 };
\`\`\`

> quoted

<https://example.com> <a@example.com> <mailto:a@example.com> [mail](mailto:a@example.com) [part](#part) [page](/a:b) ![picture](https://example.com/a.png)
[note]: words

<div class="joplin-table-wrapper"><table><tbody><tr><td colspan="2">a<br>b<ul><li>c</li></ul><ol start="2" type="a"><li value="3"><kbd>c</kbd><a href="#n1">1</a></li></ol></td><td><a href="https://example.com/a?b=1">d</a><img src="https://example.com/a.png" alt="a: b" width="2"></td></tr></tbody></table></div>

---`;

test('an ordinary article is unchanged', () => {
	// The one thing listed: inline code followed by `=`.
	const expected = ARTICLE.replace('` = fine', `\` ${Z}= fine`);
	for (const app of APPS) assert.equal(inertText(app, ARTICLE), expected, app);
});

test('long hostile text takes linear time', () => {
	const size = 1_000_000;
	const long = [
		'`', '```', ' ', '>', '`> ', '- ', '> ', '#', '# ', '1', '[^', '[', '{', '<', '\n', ':', '```x\n', 'TODO ', '[#A] ', '## ```\n',
		'```a', '~~~a', ':a', ':a:', 'a: ', '$$', '}', '>a', '\\end{',
		'](', ']:', ']( ', '](a', '<https://', 'a@', '<a@', '<a', '<td alt="', '<b alt="a"', '$', '$=', '=', '@', 'a-', 'a://', '&'
	].map((part) => part.repeat(size / part.length));
	// One start, and then a long run that more than one part of a pattern could take.
	for (const start of ['](', ']:', '](<']) for (const part of ['>', ' ', '> ', 'a']) long.push(start + part.repeat(size / part.length));
	const started = performance.now();
	for (const app of APPS) for (const text of long) inertText(app, `${text}x`);
	for (const text of long) {
		safeText(`${text}x`);
		splitBlock(`${text}x`);
		fileNameFor(`${text}x`);
	}
	assert.ok(performance.now() - started < 30_000, `${performance.now() - started}ms`);
});

test('the note’s fields are all made inert, and addresses still work', () => {
	const bad = '`= x` <% y %>';
	const address = 'https://example.com/<%={{a}}`b`\nc';
	for (const app of APPS) {
		const made = inertNote(
			app,
			note({
				key: `title:${bad}`,
				title: bad,
				site: bad,
				labels: [bad],
				url: address,
				picture: address,
				highlights: [highlight({ excerpt: bad, note: bad, tags: [bad] })]
			})
		);
		const [first] = made.highlights;
		assert.equal(made.key, inertText(app, `title:${bad}`));
		for (const value of [made.title, made.site ?? '', made.labels[0], first.excerpt, first.note, first.tags[0]]) {
			assert.equal(value, inertText(app, bad));
		}
		assert.equal(made.url, 'https://example.com/%3C%=%7B%7Ba%7D%7D%60b%60%0Ac');
		assert.equal(made.picture, made.url);
	}
	assert.equal(inertNote('logseq', note({ url: 'https://example.com/[:a]' })).url, 'https://example.com/%5B:a]');
	const made = (url: string) => inertNote('obsidian', note({ url })).url;
	assert.equal(made('http://[::1]:3000/a?b=https://c.example/&$=1'), 'http://[::1]:3000/a?b=https://c.example/&%24=1');
	assert.equal(made('https://example.com/ftp://a'), 'https://example.com/ftp%3A//a');
	assert.equal(made('obsidian://open'), `obsidian${Z}://open`);
	assert.equal(made('obsidian:open'), `obsidian${Z}:open`);
	assert.equal(made('&#111;bsidian:open'), `${Z}&#111;bsidian:open`);
	assert.equal(made('mailto:a@example.com'), 'mailto:a@example.com');
	assert.equal(made('/a:b'), '/a:b');
});

test('a file name holds no inline code or macro', () => {
	assert.equal(fileNameFor(inertText('logseq', 'a `= b` {{{query}}} <% c')), "a '= b' {query} % c");
});

test('a key the writer knew is also asked for without what made it inert', () => {
	const writer = inertWriter('logseq', { keysFor: (id: string) => [id] } as unknown as Parameters<typeof inertWriter>[1]);
	assert.deepEqual(writer.keysFor?.(`title:<${Z}%`), [`title:<${Z}%`, 'title:<%']);
	assert.deepEqual(writer.keysFor?.('item:a'), ['item:a']);
});

test('property lines cannot be slipped past a code fence', () => {
	for (const text of [
		'```js\n```x\n```\nid:: 1',
		'```js\nx\n~~~\nid:: 1\n```',
		'````\n```\nid:: 1\n````',
		'```\nid:: 1',
		'> ```\nid:: 1\n```',
		'> ```\n```\nid:: 1\n```',
		'\u00a0```\nid:: 1\n```',
		'标题:: x',
		'<hr />id:: 1',
		'<!-- a --> id:: 1',
		'$$a$$id:: 1',
		'a.b:: x',
		'## id:: 1',
		'TODO id:: 1'
	]) {
		const made = safeText(text);
		assert.deepEqual(parsed(made).properties, [], JSON.stringify(text));
		assert.deepEqual([...splitBlock(made).properties.keys()], [], JSON.stringify(text));
		for (const block of textBlocks(text)) assert.deepEqual(parsed(block).properties, [], JSON.stringify(text));
	}
	// Code is otherwise left as it is.
	assert.equal(safeText('```\nstd::cout\n- a\n```'), '```\nstd::cout\n- a\n```');
});

test('Logseq’s parser finds nothing to run in any mix of the pieces', () => {
	const pieces = [
		'```', '~~~', '````', '`', 'calc', 'js', ' ', ' ', '\n', '\n', '\n', '> ', '- ', '# ', 'TODO ', '[#A] ', '[x] ', '\t', '\x1a',
		'{', '{', '}', 'query', '#', '+', 'BEGIN_QUERY', 'END_QUERY', '[', ':', ':', 'PROPERTIES', 'END', 'id', '=', '$', '<', '%', Z,
		'<div></div>', '<hr />', '$$', '<!--', '-->', '\\begin{a}', '\\end{a}', '>', '/', 'div', '}', ']',
		'@', '@@html:', '<iframe src="https://a">', '<img src=x>', 'obsidian', '://', '](', '(', ')', '&', '\\', '!'
	];
	let seed = 1;
	const random = (below: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % 65536 % below;
	const pick = () => pieces[(seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % 997 % pieces.length];
	for (let i = 0; i < 20_000; i += 1) {
		const text = Array.from({ length: 2 + random(30) }, pick).join('');
		const made = inertText('logseq', text);
		for (const block of [safeText(made), ...textBlocks(made)]) {
			assert.deepEqual(parsed(block), { runs: [], properties: [] }, JSON.stringify(text));
		}
	}
});

test('the Device Key is only sent over https, or to this computer', async () => {
	const asked: string[] = [];
	const http: Http = async ({ url }) => {
		asked.push(url);
		return { status: 200, json: [], arrayBuffer: new ArrayBuffer(0), headers: {} };
	};
	for (const server of ['http://readmeliora.com', 'ftp://localhost', 'readmeliora.com', '', 'http://localhost.example.com', 'http://localhost@example.com']) {
		await assert.rejects(createClient(http, server, 'key').labels(), /must start with https:\/\//, server);
		await assert.rejects(createClient(http, server).pair('code', 'n', 'obsidian'), /must start with https/, server);
	}
	assert.deepEqual(asked, []);
	for (const server of ['https://readmeliora.com', 'http://localhost:5173', 'http://127.0.0.1', 'http://[::1]:3000']) {
		await createClient(http, server, 'key').labels();
	}
	assert.equal(asked.length, 4);
});

// Through the session, with the real sync and writers.

const HOSTILE = [...BOTH, ...LOGSEQ].join('\n\n');
const KEY = 'title:A `= book` <% of {{query}}';

/** A note whose every piece of web text holds every construct. */
function hostile(changes: Partial<SyncedNote> = {}): SyncedNote {
	const oneLine = '`= x` <% y %> <code> {{query}} [:div] ```dataviewjs';
	return note({
		key: 'item:a',
		title: oneLine,
		site: oneLine,
		labels: [oneLine, '```calc', ':end:'],
		url: 'https://example.com/<%{{x}}`=1`',
		picture: 'https://example.com/<code>`=1`.png',
		textPath: textPathFor('item:a'),
		textVersion: 'v1',
		highlights: [highlight({ excerpt: HOSTILE, note: HOSTILE, tags: [oneLine, 'a\n```dataview'] })],
		...changes
	});
}

/** A Highlight of a book with no Item: its key is its title. */
const titled = () => hostile({ key: KEY, kind: 'title', itemId: null, title: 'Book <% x %>', textPath: null, textVersion: null, path: null });

function run(app: NotesApp) {
	const notes = [hostile(), titled()];
	const asked: string[] = [];
	const said: string[] = [];
	const client = {
		highlights: async () => ({ full: false, hasMore: false, cursor: 'c', notes }),
		note: async (key: string) => {
			asked.push(key);
			return notes.find((n) => n.key === key) ?? null;
		},
		itemText: async () => ({ text: { id: 'a', title: HOSTILE, url: null, markdown: `---\nx: 1\n---\n\n${HOSTILE}`, updatedAt: null, truncated: false }, etag: 'v1' })
	} as unknown as Client;

	const vault = fakeVault();
	const graph = fakeGraph();
	if (app === 'logseq') Object.assign(globalThis, { logseq: graph.api });
	const logseqSettings: Settings = {
		server: 'https://readmeliora.com',
		folder: 'ReadMeliora',
		highlights: true,
		syncMinutes: 0,
		deletedHighlights: 'remove',
		filter: { labels: [], onlyWithNotes: false },
		fullText: false,
		allItems: true,
		dailyNote: false,
		templates: { name: '', header: '{{ title }} {{ site }} {{ url }}\n{{ labels | join(", ") }}', highlight: '' }
	};
	const obsidianSettings = { ...readSettings(null), headerTemplate: logseqSettings.templates.header };
	const state = { ...newPairing('key', 'here'), lastSyncAt: '' };
	const daily: string[] = [];
	const target: SyncTarget = {
		state: () => state,
		save: (changes) => void Object.assign(state, changes),
		forget: () => {},
		client: () => client,
		writer: async (_client, check) =>
			app === 'logseq'
				? GraphWriter.open(logseqSettings, 'g', check)
				: new VaultWriter(vault.app as unknown as App, client, obsidianSettings, check),
		choices: () => ({ filter: { labels: [], onlyWithNotes: false }, highlights: true, fullText: false, allItems: true }),
		daily: async (line) => void daily.push(line)
	};
	const host: SyncHost = {
		app,
		words: { place: 'vault', note: 'note', daily: 'daily note' },
		say: (text) => void said.push(text),
		started: () => () => {},
		target: () => target
	};

	const contents = (blocks: Block[]): string[] => blocks.flatMap((block) => [block.content, ...contents(block.children)]);
	/** Everything written, by name: each file's parts, or each page's blocks. */
	const written = (): [string, string[]][] => {
		if (app === 'logseq') return [...graph.pages.values()].map(({ name, blocks }) => [name, contents(blocks)]);
		return vault.files().map((file) => {
			const { frontmatter, contentStart } = getFrontMatterInfo(file.content);
			const values = Object.values(parseYaml(frontmatter) as Record<string, unknown>).flat().map(String);
			return [file.path, [file.content.slice(contentStart), ...values]];
		});
	};
	/** The key a written note or page is stored under. */
	const storedKey = () => {
		for (const [, parts] of written()) {
			for (const part of parts) {
				const found = app === 'logseq' ? /^readmeliora-id:: (title:.*)$/m.exec(part)?.[1] : /^title:[^\n]*$/.exec(part)?.[0];
				if (found && part.includes('book')) return found;
			}
		}
		assert.fail('no stored key');
	};
	return { session: createSession(host), written, storedKey, asked, said, daily, vault };
}

for (const app of APPS) {
	test(`${app}: nothing a sync writes can run, and the next sync changes nothing`, async () => {
		const sync = run(app);
		await sync.session.sync({ quiet: false });
		assert.deepEqual(sync.said, ['3 new notes.']);
		const written = sync.written();
		assert.equal(written.length, 3);
		for (const [name, parts] of written) {
			assert.doesNotMatch(name, /`|\{\{|<|\u200b/);
			for (const part of parts) assert.deepEqual(live(app, part), [], `${name}: ${JSON.stringify(part)}`);
		}
		for (const part of sync.daily) assert.deepEqual(live(app, part), []);
		// The full text arrived, through writeText.
		assert.ok(written.some(([, parts]) => parts.some((part) => part.includes('x: 1'))));
		if (app === 'obsidian') {
			for (const file of sync.vault.files()) assert.match(file.content, /^---\n(?:[\w-]+: .*\n)*?readmeliora-(?:text-)?id: /);
		}

		sync.said.length = 0;
		await sync.session.sync({ quiet: false });
		assert.deepEqual(sync.said, ['up to date.']);
		assert.deepEqual(sync.written(), written);
	});

	test(`${app}: “Resync this note” finds a title key that was made inert`, async () => {
		const sync = run(app);
		await sync.session.sync({ quiet: false });
		const stored = sync.storedKey();
		assert.notEqual(stored, KEY);
		sync.said.length = 0;
		await sync.session.sync({ quiet: false, resync: true, only: stored });
		assert.deepEqual(sync.asked, [stored, KEY]);
		assert.deepEqual(sync.said, ['note resynced.']);
		assert.equal(sync.written().length, 3);
	});
}

test('a refused address stops a sync before anything is sent', async () => {
	const client = createClient(async () => assert.fail('sent'), 'http://example.com', 'key');
	await assert.rejects(client.highlights(''), (cause: unknown) => cause instanceof ApiError && cause.status === 400);
});
