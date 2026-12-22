import { TFile, moment, normalizePath, type App } from 'obsidian';
import { record } from '../core/parse.ts';

interface DailyOptions {
	folder: string;
	format: string;
	template: string;
}

/** The core Daily Notes plugin's settings, or null when it is off. Obsidian has no public API for them. */
function dailyOptions(app: App): DailyOptions | null {
	const internal: unknown = Reflect.get(app, 'internalPlugins');
	const getPlugin: unknown = internal && typeof internal === 'object' ? Reflect.get(internal, 'getPluginById') : null;
	if (typeof getPlugin !== 'function') return null;
	const plugin = record(Reflect.apply(getPlugin, internal, ['daily-notes']) as unknown);
	const instance: unknown = plugin.instance;
	if (plugin.enabled !== true) return null;
	const options = record(instance && typeof instance === 'object' ? Reflect.get(instance, 'options') : null);
	const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
	return { folder: text(options.folder), format: text(options.format) || 'YYYY-MM-DD', template: text(options.template) };
}

/** Obsidian's moment, typed for the one thing used here. */
const momentNow = () => (moment as unknown as () => { format(format: string): string })();

async function templateText(app: App, path: string, title: string, format: string): Promise<string> {
	if (!path) return '';
	const file = app.metadataCache.getFirstLinkpathDest(path, '');
	if (!file) return '';
	const now = momentNow();
	return (await app.vault.cachedRead(file))
		.replace(/{{\s*date\s*}}/gi, now.format(format))
		.replace(/{{\s*time\s*}}/gi, now.format('HH:mm'))
		.replace(/{{\s*title\s*}}/gi, title)
		.replace(/{{\s*(date|time)\s*:\s*(.+?)}}/gi, (_match, _kind, custom: string) => now.format(custom.trim()));
}

/** Adds a line to today's Daily Note, making it first if needed. False when Daily Notes is off. */
export async function appendToDailyNote(app: App, line: string): Promise<boolean> {
	const options = dailyOptions(app);
	if (!options) return false;
	const title = momentNow().format(options.format);
	const path = normalizePath(`${options.folder ? `${options.folder}/` : ''}${title}.md`);
	let file = app.vault.getAbstractFileByPath(path);
	if (!file) {
		// The date format can hold folders of its own.
		const parts = path.split('/').slice(0, -1);
		for (let i = 1; i <= parts.length; i += 1) {
			const folder = parts.slice(0, i).join('/');
			if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
		}
		const name = title.split('/').pop() ?? title;
		file = await app.vault.create(path, await templateText(app, options.template, name, options.format));
	}
	if (!(file instanceof TFile)) return false;
	await app.vault.process(file, (content) => `${content}${content && !content.endsWith('\n') ? '\n' : ''}${line}\n`);
	return true;
}
