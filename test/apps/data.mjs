// What the stand-in for ReadMeliora holds.
const highlight = (id, excerpt, note = '', tags = []) => ({
	id,
	kind: 'text',
	color: 'green',
	excerpt,
	note,
	tags,
	page: null,
	image: null,
	path: '/app/library/x',
	createdAt: '2026-01-01T00:00:00Z',
	updatedAt: '2026-01-01T00:00:00Z'
});

const item = (id, title, changes = {}) => ({
	key: `item:${id}`,
	kind: 'item',
	itemId: id,
	removed: false,
	title,
	url: `https://example.com/${id}`,
	site: 'Example',
	savedAt: '2026-01-01T00:00:00Z',
	status: 'inbox',
	read: false,
	labels: ['Reading'],
	path: `/app/library/${id}`,
	type: 'article',
	picture: null,
	wordCount: 100,
	textPath: `/api/sync/items/${id}/text`,
	textVersion: `v1${id}`,
	highlights: [],
	deletedHighlightIds: [],
	...changes
});

/** One piece per paragraph. Those with script put their name in `window.RAN` if they run. */
const mark = (name) => `(window.RAN ??= {}).${name} = 1`;
export const hostile = [
	`\`\`\`dataviewjs\n${mark('fence')}\n\`\`\``,
	`> \`\`\`dataviewjs\n> ${mark('quoted')}\n> \`\`\``,
	`Inline \`$= ${mark('inline')}\` here and \`= 40 + 2\` too`,
	`<pre><code class="language-dataviewjs">${mark('html')}</code></pre>`,
	`<code>$= ${mark('htmlinline')}</code>`,
	`<%* ${mark('templater')} %>`,
	'```dataview\nLIST\n```',
	`    $= ${mark('indented')}`,
	`~~~\n$= ${mark('tilde')}\n~~~`,
	`\`\`\`js\n$= ${mark('language')}\n\`\`\``,
	'<iframe src="https://example.com/frame"></iframe>',
	'<a href="obsidian://new?file=Home&content=x">raw app link</a>',
	'[app link](obsidian://new?file=Home&content=x)',
	'<obsidian://new?file=Home>',
	'@@html: <b class="snippet-ran">x</b>@@',
	'{{query (page-property source)}}',
	'{{renderer :x}}',
	'#+BEGIN_QUERY\n{:title "Q" :query [:find (pull ?b [*]) :where [?b :block/name]]}\n#+END_QUERY',
	'[:div {:class "hiccup-ran"} "hiccup"]',
	'evil:: yes'
].join('\n\n');

const ARTICLE = '# Heading\n\nText of **Plain article**.\n\n- one\n- two\n\n```js\nconst a = 1;\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |';

export const library = () => ({
	/** Goes up when something changes, so the next sync sends it. */
	version: 1,
	notes: [
		item('a', 'Plain article', {
			highlights: [highlight('h1', 'First highlight\nwith two lines', 'My note', ['idea']), highlight('h2', 'Second highlight')]
		}),
		item('b', 'No highlights'),
		item('c', `Hostile <% tp.date.now() %> \`$= ${mark('title')}\` {{query}}`, {
			site: '`= 1 + 1`',
			labels: [`<%* ${mark('label')} %>`],
			highlights: [highlight('h3', hostile, hostile, ['`= 2`'])]
		})
	],
	texts: { a: ARTICLE, b: 'Only the text.', c: hostile }
});
