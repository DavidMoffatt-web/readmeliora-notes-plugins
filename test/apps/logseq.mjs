// The Logseq plugin in the real Logseq, in a file graph.
import { cpSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { hostile, library } from './data.mjs';
import { startServer } from './server.mjs';
import { FLAGS, REPO, _electron, check, finish, freshHome, logseqApp, wait, writeJson } from './setup.mjs';

const state = library();
const server = await startServer(state);
const executablePath = logseqApp();
const { home, env } = freshHome('logseq');
const graph = join(home, 'Graph');
mkdirSync(graph);
mkdirSync(join(home, '.logseq/settings'), { recursive: true });
cpSync(join(REPO, 'build/logseq-readmeliora'), join(home, 'plugin'), { recursive: true });
writeJson(join(home, '.logseq/preferences.json'), { theme: null, themes: {}, externals: [join(home, 'plugin')] });
writeJson(join(home, '.logseq/settings/readmeliora.json'), { server: server.url, syncMinutes: 'Off', disabled: false });

async function start() {
	const app = await _electron.launch({ executablePath, args: FLAGS, env });
	const page = await app.firstWindow();
	await page.waitForFunction(() => window.LSPluginCore?.registeredPlugins?.get('readmeliora')?.loaded, null, { timeout: 30_000 });
	return { app, page };
}
let { app, page } = await start();
/** Its own close waits for a person. */
async function quit() {
	const gone = new Promise((done) => app.process().once('exit', done));
	void app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
	await gone;
}
await app.evaluate(({ dialog }, folder) => {
	dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
}, graph);
await page.locator('label.action-input').first().click();
await page.waitForFunction(async () => (await logseq.api.get_current_graph()) !== null);

const pages = () => readdirSync(join(graph, 'pages')).filter((file) => file.startsWith('ReadMeliora___')).sort();
const read = (file) => readFileSync(join(graph, 'pages', file), 'utf8');
const contents = () => JSON.stringify(pages().map((file) => [file, read(file)]));
const inLibrary = () => pages().filter((file) => file.includes('___Library___'));

/** Waits until nothing has been asked or written for 3 seconds: Logseq writes files a while after a change. */
async function settled() {
	let last = '';
	for (let still = 0, i = 0; still < 6 && i < 60; i += 1) {
		await wait(500);
		const now = contents() + server.requests.length;
		still = now === last ? still + 1 : 0;
		last = now;
	}
}
async function set(key, value) {
	await page.evaluate(([name, to]) => window.LSPluginCore.registeredPlugins.get('readmeliora').settings.set(name, to), [key, value]);
	await settled();
}
async function command(name) {
	await page.keyboard.press('Escape');
	await page.keyboard.press('Control+Shift+P');
	await wait(600);
	await page.keyboard.type(`ReadMeliora: ${name}`);
	await wait(900);
	const before = server.requests.length;
	await page.keyboard.press('Enter');
	await settled();
	check(`the "${name}" command syncs`, server.requests.length > before);
}
/** What runs on a page, as shown. */
async function shown(name, shot) {
	await page.evaluate((to) => logseq.api.push_state('page', { name: to }), name);
	await wait(1200);
	await page.screenshot({ path: join(home, 'shots', `${shot}.png`) });
	return page.evaluate(() =>
		['.custom-query', '.macro', '.hiccup-ran', '.snippet-ran', 'iframe', 'a[href^="obsidian:"]'].filter((what) => document.querySelector(`#main-content-container ${what}`))
	);
}

await settled();
await set('pairingCode', 'ABCD1234');
check('pairing makes a Highlight Page for each article with highlights', pages().length === 2 && !inLibrary().length, pages().join());
await set('allItems', true);
check('Sync all items makes a Library Page for every Item', inLibrary().length === 3, pages().join());
check(
	'Library Pages hold their text',
	read('ReadMeliora___Library___Plain article.md').includes('const a = 1;') &&
		read('ReadMeliora___Library___No highlights.md').includes('Only the text.')
);

const first = contents();
await command('Resync all');
check('Resync all makes no copies and changes nothing', contents() === first, pages().join());

const names = await page.evaluate(async () => (await logseq.api.get_all_pages()).map((entry) => entry['original-name'] ?? entry.originalName));
const ours = names.filter((name) => /^ReadMeliora\/.+\/./.test(name));
check('every page is in the graph', ours.length === 5, ours.join());
for (const [i, name] of ours.entries()) {
	const live = await shown(name, `page-${i}`);
	check(`nothing runs in ${name}`, !live.length, live.join());
}

// The same text put there by hand, to show that these checks can fail.
await page.evaluate(async (pieces) => {
	await logseq.api.create_page('By hand', {}, { redirect: false, createFirstBlock: false });
	for (const piece of pieces) await logseq.api.append_block_in_page('By hand', piece);
}, hostile.split('\n\n'));
const live = await shown('By hand', 'by-hand');
const all = ['.custom-query', '.hiccup-ran', '.snippet-ran', 'iframe', 'a[href^="obsidian:"]'];
check('the same text put there by hand does run', all.every((what) => live.includes(what)), live.join());

await page.evaluate(async () => {
	const [, highlight] = await logseq.api.get_page_blocks_tree('ReadMeliora/Highlights/Plain article');
	await logseq.api.insert_block(highlight.uuid, 'My own words', { sibling: false });
});
await settled();
await quit();
state.version += 1;
state.notes[0].highlights = [{ ...state.notes[0].highlights[0], excerpt: 'Changed highlight' }];
Object.assign(state.notes[1], { removed: true, path: null, textPath: null });
({ app, page } = await start());
await page.waitForFunction(async () => (await logseq.api.get_current_graph()) !== null);
await wait(5000);
await settled();
const changed = read('ReadMeliora___Highlights___Plain article.md');
check(
	'after a restart, a page is updated and keeps what I wrote',
	changed.includes('Changed highlight') && !changed.includes('Second highlight') && changed.includes('My own words'),
	changed
);
check('the Library Page of a deleted article goes', !pages().includes('ReadMeliora___Library___No highlights.md'), pages().join());
await quit();
finish();
