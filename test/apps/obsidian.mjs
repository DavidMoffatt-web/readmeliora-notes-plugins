// The Obsidian plugin in the real Obsidian, beside Dataview and Templater with everything they can run on.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostile, library } from './data.mjs';
import { startServer } from './server.mjs';
import { FLAGS, REPO, check, chromium, finish, freshHome, markdownIn, obsidianApp, obsidianPlugin, wait, writeJson } from './setup.mjs';

const state = library();
const server = await startServer(state);
const executable = obsidianApp();
const { home, env } = freshHome('obsidian');
const vault = join(home, 'Vault');
const plugins = join(vault, '.obsidian/plugins');
const others = [obsidianPlugin('blacksmithgu/obsidian-dataview'), obsidianPlugin('SilentVoid13/Templater')].filter(Boolean);
const templater = others.some(({ id }) => id === 'templater-obsidian');

for (const { id, path } of others) cpSync(path, join(plugins, id), { recursive: true });
mkdirSync(join(plugins, 'readmeliora'), { recursive: true });
for (const file of ['main.js', 'manifest.json', 'styles.css']) cpSync(join(REPO, file), join(plugins, 'readmeliora', file));
writeJson(join(plugins, 'readmeliora/data.json'), { server: server.url, syncMinutes: 0 });
writeJson(join(plugins, 'dataview/data.json'), { enableDataviewJs: true, enableInlineDataviewJs: true, enableInlineDataview: true });
const ids = [...others.map(({ id }) => id), 'readmeliora'];
writeJson(join(vault, '.obsidian/community-plugins.json'), ids);
// Or it asks before a rename.
writeJson(join(vault, '.obsidian/app.json'), { alwaysUpdateLinks: true });
mkdirSync(join(home, 'config/obsidian'));
writeJson(join(home, 'config/obsidian/obsidian.json'), { vaults: { test: { path: vault, ts: Date.now(), open: true } } });

const errors = [];
const PORT = 9333;

async function start() {
	const app = spawn(executable, [...FLAGS, `--remote-debugging-port=${PORT}`], { env, stdio: 'ignore' });
	let browser;
	for (let i = 0; i < 60 && !browser; i += 1) {
		await wait(300);
		browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => undefined);
	}
	let page;
	for (let i = 0; i < 60 && !page; i += 1) {
		await wait(200);
		page = browser.contexts()[0].pages().find((candidate) => candidate.url().includes('index.html'));
	}
	page.on('pageerror', (error) => errors.push(String(error)));
	page.on('console', (message) => {
		// Dataview's own complaint, when a note it was about to read has just been deleted or made again.
		if (message.text().includes('Cannot index file, since it has no Obsidian file metadata')) return;
		if (message.type() === 'error' && /readmeliora/i.test(message.text())) errors.push(message.text());
	});
	await page.waitForFunction(() => typeof app !== 'undefined' && app.workspace?.layoutReady);
	// Templater only runs on new files when this device says so.
	await page.evaluate(async () => {
		const setting = { trigger_on_file_creation: true, enable_startup_templates: false, enable_system_commands: false };
		app.saveLocalStorage('templater-local-settings', setting);
		if (!app.plugins.isEnabled()) await app.plugins.setEnable(true);
	});
	await page.waitForFunction((all) => all.every((id) => app.plugins.plugins[id]), ids);
	await page.getByText('Trust author and enable plugins').click({ timeout: 1000 }).catch(() => {});
	await page.keyboard.press('Escape');
	return {
		page,
		stop: async () => {
			const gone = new Promise((done) => app.once('exit', done));
			app.kill();
			await gone;
		}
	};
}

let { page, stop } = await start();

/** Runs something that syncs, and waits for that sync and the app's own work after it. */
async function synced(run, ...args) {
	const before = await page.evaluate(() => app.plugins.plugins.readmeliora.settings.lastSyncAt);
	await page.evaluate(run, ...args);
	await page.waitForFunction((last) => app.plugins.plugins.readmeliora.settings.lastSyncAt !== last, before);
	await wait(1000);
}
const command = (id) => synced((name) => void app.commands.executeCommandById(`readmeliora:${name}`), id);
const files = () => markdownIn(join(vault, 'ReadMeliora'));
const read = (file) => readFileSync(join(vault, 'ReadMeliora', file), 'utf8');
const contents = () => JSON.stringify(files().map((file) => [file, read(file)]));
const inLibrary = () => files().filter((file) => file.startsWith('Library/'));

/** Opens a note both ways; how many query results, frames and links that work the app show. */
async function open(path, shot) {
	let results = 0;
	for (const mode of ['source', 'preview']) {
		await page.evaluate(
			async ([file, view]) => {
				await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(file), { state: { mode: view, source: false } });
			},
			[path, mode]
		);
		await wait(700);
		results += await page.evaluate(
			() =>
				document.querySelectorAll('.workspace-leaf.mod-active :is([class*=block-language-dataview], .dataview, .markdown-preview-view iframe, a[href^="obsidian:"])')
					.length
		);
		await page.screenshot({ path: join(home, 'shots', `${shot}-${mode}.png`) });
	}
	return results;
}
const ran = () => page.evaluate(() => Object.keys(window.RAN ?? {}));

// Before pairing: the way to an account, for people who find the plugin first.
await page.evaluate(() => {
	app.setting.open();
	app.setting.openTabById('readmeliora');
});
await wait(1500);
const opened = await page.evaluate(() => {
	const rows = [...app.plugins.plugins.readmeliora.settingTab.containerEl.querySelectorAll('.setting-item')].slice(0, 2);
	const real = window.open;
	const urls = [];
	window.open = (url) => void urls.push(url);
	for (const row of rows) row.querySelector('button').click();
	window.open = real;
	return [...rows.map((row) => row.querySelector('.setting-item-name').textContent), ...urls].join();
});
check(
	'an unpaired vault offers Create account, then Get a code',
	opened === `ReadMeliora account,Connection,${server.url}/signup,${server.url}/app/settings/devices?pair=obsidian`,
	opened
);
await page.evaluate(() => app.setting.close());

await synced(async () => {
	await app.plugins.plugins.readmeliora.pair('ABCD1234');
});
check('pairing makes a Highlight Note for each article with highlights', files().length === 2 && !inLibrary().length, files().join());

await synced(async () => {
	const plugin = app.plugins.plugins.readmeliora;
	plugin.settings.allItems = true;
	await plugin.saveSettings();
	plugin.syncSoon();
});
check('Sync all items makes a Library Note for every Item', inLibrary().length === 3, files().join());
check('Library Notes hold their text', read('Library/Plain article.md').includes('const a = 1;') && read('Library/No highlights.md').includes('Only the text.'));

const first = contents();
await command('resync-all');
await command('resync-all');
check('Resync all, twice, makes no copies and changes nothing', contents() === first, files().join());

await page.evaluate(async () => {
	for (const file of app.vault.getFiles()) if (file.path.includes('/Library/')) await app.vault.delete(file);
});
await wait(1000);
await command('resync-all');
check('Library Notes deleted by hand come back with their text', contents() === first, files().join());

for (const [i, file] of files().entries()) {
	const results = await open(`ReadMeliora/${file}`, `note-${i}`);
	check(`nothing runs in ${file}`, !results && !(await ran()).length, `${results} results; ran ${await ran()}`);
}
await open('ReadMeliora/Highlights/Plain article.md', 'highlights');
const colour = await page.evaluate(() => getComputedStyle(document.querySelector('.callout')).backgroundColor);
check('a highlight has its colour', colour === 'rgba(34, 197, 94, 0.1)', colour);

// The same text put there by hand, to show that these checks can fail.
const pieces = hostile.split('\n\n').slice(0, 14);
const results = [];
for (const [i, text] of pieces.entries()) {
	await page.evaluate(async ([n, content]) => void (await app.vault.create(`By hand ${n}.md`, content)), [i, text]);
	await wait(300);
	results.push(await open(`By hand ${i}.md`, `by-hand-${i}`));
}
await wait(1000);
const expected = ['fence', 'quoted', 'inline', 'html', 'htmlinline', 'indented', 'tilde', 'language', ...(templater ? ['templater'] : [])];
const names = await ran();
check('the same text put there by hand does run', results[6] > 0 && expected.every((name) => names.includes(name)), `ran ${names}; ${results} results`);
check('and shows the frame and the links', results.slice(10).every((shown) => shown > 0), results.join());

// The settings, which Obsidian draws in two ways depending on its version.
await page.evaluate(() => {
	app.setting.open();
	app.setting.openTabById('readmeliora');
});
await wait(1500);
const shown = await page.evaluate(() => {
	const rows = [...app.plugins.plugins.readmeliora.settingTab.containerEl.querySelectorAll('.setting-item')];
	return rows.map((row) => ({
		name: row.querySelector('.setting-item-name')?.textContent ?? '',
		desc: row.querySelector('.setting-item-description')?.textContent ?? '',
		controls: row.querySelectorAll('button, input, select, textarea, .clickable-icon').length
	}));
});
const wanted =
	"Connection,Folder,Highlights,Full text of highlighted articles,Sync all items,Sync automatically,Deleted in ReadMeliora,What syncs,Only these labels,Only Items with notes,,Add syncs to today's daily note,Templates,,Note name,Header,Highlight,Feedback";
const bare = 'What syncs,Templates,,Feedback';
const namesOf = (rows) => rows.map(({ name }) => name).join();
check('every setting is there once, with its controls', namesOf(shown) === wanted && namesOf(shown.filter(({ controls }) => !controls)) === bare, JSON.stringify(shown));
check('and its description', namesOf(shown.filter(({ desc }) => !desc)) === 'What syncs,Templates', JSON.stringify(shown));
const toggled = await page.evaluate(async () => {
	const plugin = app.plugins.plugins.readmeliora;
	const toggle = (name) =>
		[...plugin.settingTab.containerEl.querySelectorAll('.setting-item')]
			.find((row) => row.querySelector('.setting-item-name')?.textContent === name)
			.querySelector('.checkbox-container');
	const states = () => ['Full text of highlighted articles', 'Sync all items'].map((name) => toggle(name).classList.contains('is-enabled'));
	const before = states();
	toggle('Sync all items').click();
	await new Promise((done) => setTimeout(done, 800));
	const off = [...states(), (await plugin.loadData()).allItems];
	toggle('Sync all items').click();
	await new Promise((done) => setTimeout(done, 3000));
	return JSON.stringify([before, off, [...states(), (await plugin.loadData()).allItems]]);
});
check('a setting is kept, and changes the ones that depend on it', toggled === '[[true,true],[false,false,false],[true,true,true]]', toggled);
await page.evaluate(() => app.setting.close());

await page.evaluate(async () => {
	const file = app.vault.getAbstractFileByPath('ReadMeliora/Highlights/Plain article.md');
	await app.vault.append(file, '\nMy own words');
	await app.fileManager.renameFile(file, 'Moved.md');
});
await wait(1000);
await stop();
state.version += 1;
state.notes[0].highlights = [{ ...state.notes[0].highlights[0], excerpt: 'Changed highlight' }];
({ page, stop } = await start());
await wait(3000);
const moved = readFileSync(join(vault, 'Moved.md'), 'utf8');
check(
	'after a restart, a moved note is updated where it is and keeps what I wrote',
	moved.includes('Changed highlight') && !moved.includes('Second highlight') && moved.includes('My own words') && files().length === 4,
	moved
);

state.version += 1;
Object.assign(state.notes[1], { removed: true, path: null, textPath: null });
await command('sync-now');
check('the Library Note of a deleted article goes', !files().includes('Library/No highlights.md'), files().join());
check('no errors', !errors.length, errors.join('\n'));
await stop();
finish();
