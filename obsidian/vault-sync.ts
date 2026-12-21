import { TFile, TFolder, getFrontMatterInfo, normalizePath, parseYaml, type App } from 'obsidian';
import type { Client } from '../core/client.ts';
import {
	ID_PROPERTY,
	TEXT_ID_PROPERTY,
	changedHighlights,
	findSection,
	frontMatterFor,
	fullText,
	managedSection,
	replaceSection,
	sectionBroken,
	textSection,
	updateNote
} from '../core/markdown.ts';
import { TEXT_FOLDER, cleanFolder, findIgnoringCase, folderFor, placeName } from '../core/naming.ts';
import { record } from '../core/parse.ts';
import { StopSync, type NoteWriter, type WriteOutcome } from '../core/sync.ts';
import { OBSIDIAN_HIGHLIGHT_TEMPLATE, Renderer } from '../core/templates.ts';
import type { ItemText, SyncedNote } from '../core/types.ts';
import type { ReadMelioraSettings } from './settings.ts';

const IMAGE_PREFIX = 'readmeliora-';
const FULL_TEXT_PROPERTY = 'full-text';

const IMAGE_TYPES: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'image/gif': 'gif'
};

const brokenMessage = (file: TFile) =>
	`"${file.basename}" has a ReadMeliora start marker but no end marker, so it was left alone. Put "%% readmeliora:end %%" back on its own line, or delete the start marker.`;

/** Writes Highlight Notes into the vault. Made anew for each sync. */
export class VaultWriter implements NoteWriter {
	private readonly app: App;
	private readonly client: Client;
	private readonly settings: ReadMelioraSettings;
	/** Throws when nothing more may be written. */
	private readonly check: () => void;
	private readonly notesByKey = new Map<string, TFile>();
	private readonly textsByKey = new Map<string, TFile>();
	/** Screenshots already saved, by Highlight id. */
	private readonly imagesById = new Map<string, TFile>();
	readonly renderer: Renderer;

	constructor(app: App, client: Client, settings: ReadMelioraSettings, check: () => void) {
		this.check = check;
		this.app = app;
		this.client = client;
		this.settings = settings;
		this.renderer = new Renderer(
			{ name: settings.nameTemplate, header: settings.headerTemplate, highlight: settings.highlightTemplate },
			OBSIDIAN_HIGHLIGHT_TEMPLATE
		);
		this.indexNotes();
	}

	/** Finds the vault's notes by their ReadMeliora id, wherever the user moved them, and saved screenshots. */
	private indexNotes(): void {
		for (const file of this.app.vault.getFiles()) {
			if (file.extension === 'md') {
				const frontMatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
				const key: unknown = frontMatter?.[ID_PROPERTY];
				const textKey: unknown = frontMatter?.[TEXT_ID_PROPERTY];
				if (typeof key === 'string' && !this.notesByKey.has(key)) this.notesByKey.set(key, file);
				if (typeof textKey === 'string' && !this.textsByKey.has(textKey)) this.textsByKey.set(textKey, file);
			} else if (file.basename.startsWith(IMAGE_PREFIX)) {
				this.imagesById.set(file.basename.slice(IMAGE_PREFIX.length, IMAGE_PREFIX.length + 36), file);
			}
		}
	}

	private current(map: Map<string, TFile>, key: string): TFile | null {
		const file = map.get(key);
		return file && this.app.vault.getAbstractFileByPath(file.path) instanceof TFile ? file : null;
	}

	exists(key: string): boolean {
		return this.current(this.notesByKey, key) !== null;
	}

	async write(note: SyncedNote): Promise<WriteOutcome> {
		this.check();
		const { server } = this.settings;
		let file = this.current(this.notesByKey, note.key);
		let path = file?.path;
		if (!path) {
			const folder = folderFor(note, this.settings.folder, this.settings.typeFolders);
			const placed = await this.place(folder, this.renderer.name(note, server), ID_PROPERTY, note.key);
			path = placed.path;
			file = placed.file;
			if (file) this.notesByKey.set(note.key, file);
		}
		if (file && sectionBroken(await this.app.vault.read(file))) throw new Error(brokenMessage(file));
		const images = await this.images(note, path);
		this.check();
		const section = managedSection(note, server, images, this.renderer);

		let target: TFile;
		let before = '';
		if (file) {
			const keep = this.settings.deletedHighlights === 'keep';
			before = await this.app.vault.read(file);
			await this.app.vault.process(file, (content) => updateNote(content, note, section, keep));
			target = file;
		} else {
			target = await this.app.vault.create(path, `${section}\n`);
			this.notesByKey.set(note.key, target);
		}
		const owned = frontMatterFor(note, server);
		await this.app.fileManager.processFrontMatter(target, (frontMatter: Record<string, unknown>) => {
			for (const [name, value] of Object.entries(owned)) {
				if (value === undefined) delete frontMatter[name];
				else frontMatter[name] = value;
			}
		});
		const after = await this.app.vault.read(target);
		return {
			status: !file ? 'created' : before === after ? 'unchanged' : 'updated',
			link: this.app.metadataCache.fileToLinktext(target, ''),
			highlights: changedHighlights(before, after)
		};
	}

	async hasText(key: string): Promise<boolean> {
		const file = this.current(this.textsByKey, key);
		return !!file && findSection(await this.app.vault.cachedRead(file)) !== null;
	}

	/** Saves the full text as `<folder>/Full text/<name>` and links it from the Highlight Note. */
	async writeText(key: string, text: ItemText): Promise<void> {
		this.check();
		const note = this.current(this.notesByKey, key);
		if (!note) return;
		const section = textSection(fullText(text, this.settings.server));
		let file = this.current(this.textsByKey, key);
		if (!file) {
			const folder = `${cleanFolder(this.settings.folder)}/${TEXT_FOLDER}`;
			const placed = await this.place(folder, note.basename, TEXT_ID_PROPERTY, key);
			file = placed.file ?? (await this.app.vault.create(placed.path, `${section}\n`));
			this.textsByKey.set(key, file);
		}
		if (sectionBroken(await this.app.vault.read(file))) throw new Error(brokenMessage(file));
		await this.app.vault.process(file, (content) => replaceSection(content, section));
		await this.app.fileManager.processFrontMatter(file, (frontMatter: Record<string, unknown>) => {
			frontMatter.title = text.title;
			if (text.url) frontMatter.source = text.url;
			frontMatter[TEXT_ID_PROPERTY] = key;
		});
		const link = `[[${this.app.metadataCache.fileToLinktext(file, note.path)}]]`;
		await this.app.fileManager.processFrontMatter(note, (frontMatter: Record<string, unknown>) => {
			frontMatter[FULL_TEXT_PROPERTY] = link;
		});
	}

	/** The folder, made if needed, using one that differs only in case. */
	private async ensureFolder(path: string): Promise<TFolder> {
		let folder = this.app.vault.getRoot();
		for (const part of path.split('/')) {
			let child = findIgnoringCase(folder.children, part);
			if (!child) child = await this.app.vault.createFolder(folder.isRoot() ? part : `${folder.path}/${part}`);
			if (!(child instanceof TFolder)) throw new Error(`"${child.path}" is a file, so the folder could not be made.`);
			folder = child;
		}
		return folder;
	}

	/** The id in a file's front matter, read from the file: the metadata cache may not have it yet. */
	private async idIn(file: TFile, property: string): Promise<unknown> {
		const { frontmatter } = getFrontMatterInfo(await this.app.vault.read(file));
		try {
			return record(parseYaml(frontmatter) as unknown)[property];
		} catch {
			return null;
		}
	}

	/** Where a note goes in `folder`: a free path, or the file already there with its id. */
	private async place(
		folderPath: string,
		name: string,
		property: string,
		key: string
	): Promise<{ path: string; file: TFile | null }> {
		const folder = await this.ensureFolder(normalizePath(folderPath));
		let found: TFile | null = null;
		const placed = await placeName(name, async (candidate) => {
			const entry = findIgnoringCase(folder.children, `${candidate}.md`);
			if (!entry) return 'free';
			if (!(entry instanceof TFile) || (await this.idIn(entry, property)) !== key) return 'taken';
			found = entry;
			return 'same';
		});
		return { path: normalizePath(`${folder.path}/${placed.name}.md`), file: found };
	}

	/**
	 * Screenshot Highlights' images, saved once to the vault's attachments folder as
	 * readmeliora-<highlight id>.<ext>. Returns the file names to embed, by Highlight id.
	 */
	private async images(note: SyncedNote, notePath: string): Promise<Map<string, string>> {
		const names = new Map<string, string>();
		for (const highlight of note.highlights) {
			if (!highlight.image) continue;
			const saved = this.imagesById.get(highlight.id);
			if (saved && this.app.vault.getAbstractFileByPath(saved.path)) {
				names.set(highlight.id, saved.name);
				continue;
			}
			try {
				const { bytes, type } = await this.client.download(highlight.image);
				const extension = IMAGE_TYPES[type.split(';')[0].trim()] ?? 'png';
				this.check();
				const path = await this.app.fileManager.getAvailablePathForAttachment(`${IMAGE_PREFIX}${highlight.id}.${extension}`, notePath);
				const file = await this.app.vault.createBinary(path, bytes);
				this.imagesById.set(highlight.id, file);
				names.set(highlight.id, file.name);
			} catch (cause) {
				if (cause instanceof StopSync) throw cause;
				// The note still syncs with its text; the image is tried again next time the note changes.
				console.warn('ReadMeliora: could not download a screenshot', cause);
			}
		}
		return names;
	}
}
