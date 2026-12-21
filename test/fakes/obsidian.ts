// Just enough of Obsidian, in memory, for the vault writer. Front matter is one JSON value per line.
export class TAbstractFile {
	path = '';
	name = '';
	parent: TFolder | null = null;
}

export class TFile extends TAbstractFile {
	content = '';
	get extension() {
		return this.name.split('.').pop() ?? '';
	}
	get basename() {
		return this.name.slice(0, -this.extension.length - 1);
	}
}

export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = [];
	isRoot() {
		return this.path === '';
	}
}

export const normalizePath = (path: string) => path.replace(/\/+/g, '/').replace(/^\/|\/$/g, '');

export function getFrontMatterInfo(content: string) {
	const match = /^---\n([\s\S]*?)\n?---\n/.exec(content);
	return { frontmatter: match?.[1] ?? '', contentStart: match?.[0].length ?? 0 };
}

export function parseYaml(yaml: string): unknown {
	return Object.fromEntries(
		yaml
			.split('\n')
			.filter(Boolean)
			.map((line) => {
				const at = line.indexOf(': ');
				return [line.slice(0, at), JSON.parse(line.slice(at + 2)) as unknown];
			})
	);
}

const properties = (content: string) => parseYaml(getFrontMatterInfo(content).frontmatter) as Record<string, unknown>;

export function fakeVault() {
	const root = new TFolder();
	const all = new Map<string, TAbstractFile>();
	const trashed: TFile[] = [];
	const add = <T extends TAbstractFile>(item: T, path: string): T => {
		const at = path.lastIndexOf('/');
		const parent = at < 0 ? root : (all.get(path.slice(0, at)) as TFolder);
		Object.assign(item, { path, name: path.slice(at + 1), parent });
		parent.children.push(item);
		all.set(path, item);
		return item;
	};
	const files = () => [...all.values()].filter((item): item is TFile => item instanceof TFile);
	const vault = {
		getRoot: () => root,
		getFiles: files,
		getAbstractFileByPath: (path: string) => all.get(path) ?? null,
		createFolder: async (path: string) => add(new TFolder(), path),
		create: async (path: string, content: string) => {
			if (all.has(path)) throw new Error('File already exists.');
			return add(Object.assign(new TFile(), { content }), path);
		},
		read: async (file: TFile) => file.content,
		cachedRead: async (file: TFile) => file.content,
		process: async (file: TFile, change: (content: string) => string) => (file.content = change(file.content))
	};
	const fileManager = {
		processFrontMatter: async (file: TFile, change: (frontMatter: Record<string, unknown>) => void) => {
			const frontMatter = properties(file.content);
			change(frontMatter);
			const yaml = Object.entries(frontMatter)
				.map(([name, value]) => `${name}: ${JSON.stringify(value)}\n`)
				.join('');
			file.content = `---\n${yaml}---\n${file.content.slice(getFrontMatterInfo(file.content).contentStart)}`;
		},
		trashFile: async (file: TFile) => {
			all.delete(file.path);
			const siblings = file.parent?.children ?? [];
			siblings.splice(siblings.indexOf(file), 1);
			trashed.push(file);
		}
	};
	const metadataCache = {
		getFileCache: (file: TFile) => ({ frontmatter: properties(file.content) }),
		fileToLinktext: (file: TFile) => file.path.replace(/\.md$/, '')
	};
	const file = (path: string) => {
		const found = all.get(path);
		return found instanceof TFile ? found : null;
	};
	return { app: { vault, fileManager, metadataCache }, file, files, trashed, properties: (path: string) => properties(file(path)?.content ?? '') };
}
