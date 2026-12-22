// Fetches the real apps once, and what both runs share. Needs Linux with xvfb, and Playwright.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const REPO = join(import.meta.dirname, '../..');
export const APPS = process.env.APPS_DIR ?? join(tmpdir(), 'readmeliora-apps');
const OBSIDIAN = process.env.OBSIDIAN_VERSION ?? '1.15.1';
const LOGSEQ = process.env.LOGSEQ_VERSION ?? '0.10.9';
const GITHUB = 'https://github.com';

function playwright() {
	for (const from of [join(REPO, 'package.json'), '/']) {
		try {
			return createRequire(from)('playwright');
		} catch {
			// Tried elsewhere.
		}
	}
	throw new Error('Playwright is needed: npm install --no-save playwright');
}
export const { chromium, _electron } = playwright();

/** Downloads into `dir` unless it is there, moved into place only once it is whole. */
function fetched(dir, fill) {
	const path = join(APPS, dir);
	if (!existsSync(path)) {
		const part = `${path}.part`;
		rmSync(part, { recursive: true, force: true });
		mkdirSync(part, { recursive: true });
		fill(part);
		renameSync(part, path);
	}
	return path;
}
const curl = (url, file) => execFileSync('curl', ['-fsSL', '-o', file, url]);

export function obsidianApp() {
	const name = `obsidian-${OBSIDIAN}`;
	const path = fetched(name, (part) => {
		curl(`${GITHUB}/obsidianmd/obsidian-releases/releases/download/v${OBSIDIAN}/${name}.tar.gz`, join(part, 'app.tar.gz'));
		execFileSync('tar', ['xzf', 'app.tar.gz', '--strip-components=1'], { cwd: part });
		rmSync(join(part, 'app.tar.gz'));
	});
	return join(path, 'obsidian');
}

export function logseqApp() {
	const path = fetched(`logseq-${LOGSEQ}`, (part) => {
		curl(`${GITHUB}/logseq/logseq/releases/download/${LOGSEQ}/Logseq-linux-x64-${LOGSEQ}.zip`, join(part, 'app.zip'));
		execFileSync('unzip', ['-q', 'app.zip'], { cwd: part });
		rmSync(join(part, 'app.zip'));
	});
	return join(path, 'Logseq-linux-x64', 'Logseq');
}

/** A community plugin of Obsidian's, or null when this Obsidian is too old for it. */
export function obsidianPlugin(repository) {
	const path = fetched(repository.split('/')[1], (part) => {
		for (const file of ['main.js', 'manifest.json', 'styles.css']) {
			curl(`${GITHUB}/${repository}/releases/latest/download/${file}`, join(part, file));
		}
	});
	const { id, minAppVersion } = JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf8'));
	return minAppVersion.localeCompare(OBSIDIAN, 'en', { numeric: true }) > 0 ? null : { id, path };
}

/** An empty home for one run, with what is in `run/<name>` afterwards kept to look at. */
export function freshHome(name) {
	const home = join(APPS, 'run', name);
	rmSync(home, { recursive: true, force: true });
	mkdirSync(join(home, 'config'), { recursive: true });
	mkdirSync(join(home, 'shots'));
	// Without a proxy the apps cannot reach anything but the test server.
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/proxy/i.test(key)));
	return { home, env: { ...env, HOME: home, XDG_CONFIG_HOME: join(home, 'config') } };
}

export const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export const FLAGS = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'];
export const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value));
export const markdownIn = (dir) => readdirSync(dir, { recursive: true }).filter((file) => file.endsWith('.md')).sort();

let failed = 0;
export function check(name, passed, detail = '') {
	if (!passed) failed += 1;
	console.log(passed ? `ok    ${name}` : `FAIL  ${name}\n      ${detail}`);
}
export function finish() {
	console.log(failed ? `${failed} failed` : 'all passed');
	process.exit(failed ? 1 : 0);
}
