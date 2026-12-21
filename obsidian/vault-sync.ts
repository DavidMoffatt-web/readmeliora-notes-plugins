import { TFile, TFolder, normalizePath, type App } from 'obsidian';
import type { Client } from '../core/client.ts';
import {
	ID_PROPERTY,
	TEXT_ID_PROPERTY,
	changedHighlights,
	frontMatterFor,
	managedSection,
	replaceSection,
	textSection,
	updateNote
} from '../core/markdown.ts';
import { TEXT_FOLDER, cleanFolder, folderFor, freeName } from '../core/naming.ts';
import type { NoteWriter, WriteOutcome } from '../core/sync.ts';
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

/** Writes Highlight Notes into the vault. Made anew for each sync. */
export class VaultWriter implements NoteWriter {
	private readonly app: App;
	private readonly client: Client;
	private readonly settings: ReadMelioraSettings;
	private readonly notesByKey = new Map<string, TFile>();
	private readonly textsByKey = new Map<string, TFile>();
	/** Screenshots already saved, by Highlight id. */
	private readonly imagesById = new Map<string, TFile>();
	readonly renderer: Renderer;

	constructor(app: App, client: Client, settings: ReadMelioraSettings) {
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
		const { server } = this.settings;
		const file = this.current(this.notesByKey, note.key);
		const path = file?.path ?? (await this.newPath(folderFor(note, this.settings.folder, this.settings.typeFolders), this.renderer.name(note, server)));
		const images = await this.images(note, path);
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

	/** Saves the full text as `<folder>/Full text/<name>` and links it from the Highlight Note. */
	async writeText(key: string, text: ItemText): Promise<void> {
		const note = this.current(this.notesByKey, key);
		if (!note) return;
		const section = textSection(text.markdown);
		let file = this.current(this.textsByKey, key);
		if (file) {
			await this.app.vault.process(file, (content) => replaceSection(content, section));
		} else {
			const path = await this.newPath(`${cleanFolder(this.settings.folder)}/${TEXT_FOLDER}`, note.basename);
			file = await this.app.vault.create(path, `${section}\n`);
			this.textsByKey.set(key, file);
		}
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

	private async ensureFolder(folder: string): Promise<void> {
		const parts = folder.split('/');
		for (let i = 1; i <= parts.length; i += 1) {
			const path = parts.slice(0, i).join('/');
			if (!(this.app.vault.getAbstractFileByPath(path) instanceof TFolder)) await this.app.vault.createFolder(path);
		}
	}

	/** A free path for a new note in `folder`. */
	private async newPath(folder: string, name: string): Promise<string> {
		const clean = normalizePath(folder);
		await this.ensureFolder(clean);
		const free = await freeName(name, (candidate) => this.app.vault.getAbstractFileByPath(normalizePath(`${clean}/${candidate}.md`)) !== null);
		return normalizePath(`${clean}/${free}.md`);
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
				const path = await this.app.fileManager.getAvailablePathForAttachment(`${IMAGE_PREFIX}${highlight.id}.${extension}`, notePath);
				const file = await this.app.vault.createBinary(path, bytes);
				this.imagesById.set(highlight.id, file);
				names.set(highlight.id, file.name);
			} catch (cause) {
				// The note still syncs with its text; the image is tried again next time the note changes.
				console.warn('ReadMeliora: could not download a screenshot', cause);
			}
		}
		return names;
	}
}
