import { TFile, TFolder, getFrontMatterInfo, normalizePath, parseYaml, type App, type TAbstractFile } from 'obsidian';
import type { Client } from '../core/client.ts';
import {
	nothingOfTheirs,
	readTextSection,
	replaceTextSection,
	textOrLink,
	textSection,
	withDeletedNotice,
	withPlaceholder
} from '../core/library.ts';
import {
	DELETED_STATUS,
	ID_PROPERTY,
	TEXT_ID_PROPERTY,
	changedHighlights,
	managedSection,
	ownStatus,
	sectionBroken,
	updateNote
} from '../core/markdown.ts';
import { HIGHLIGHTS_FOLDER, LIBRARY_FOLDER, cleanFolder, placeName } from '../core/naming.ts';
import { record } from '../core/parse.ts';
import { FULL_TEXT_LINK, HIGHLIGHTS_LINK, frontMatterFor, libraryFrontMatter } from '../core/properties.ts';
import { StopSync, type NoteWriter, type WriteOutcome } from '../core/sync.ts';
import { OBSIDIAN_HIGHLIGHT_TEMPLATE, Renderer } from '../core/templates.ts';
import type { ItemText, SyncedNote } from '../core/types.ts';
import type { ReadMelioraSettings } from './settings.ts';

const IMAGE_PREFIX = 'readmeliora-';

const IMAGE_TYPES: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'image/gif': 'gif'
};

const brokenMessage = (file: TFile) =>
	`"${file.basename}" has a ReadMeliora start marker but no end marker, so it was left alone. Put "%% readmeliora:end %%" back on its own line, or delete the start marker.`;

/** A folder and what it holds by lower-case name, as the file systems Obsidian runs on mostly ignore case. */
interface Folder {
	folder: TFolder;
	children: Map<string, TAbstractFile>;
}

/** Writes Highlight Notes and Library Notes into the vault. Made anew for each sync. */
export class VaultWriter implements NoteWriter {
	private readonly app: App;
	private readonly client: Client;
	private readonly settings: ReadMelioraSettings;
	/** Throws when nothing more may be written. */
	private readonly check: () => void;
	private readonly notesByKey = new Map<string, TFile>();
	/** Library Notes. */
	private readonly textsByKey = new Map<string, TFile>();
	/** The id of every note found or made, so a taken name is known without reading the file. */
	private readonly ids = new Map<TFile, string>();
	/** Folders looked into, so placing a note does not go through all their files again. */
	private readonly folders = new Map<string, Folder>();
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
				if (typeof key === 'string') {
					this.ids.set(file, `${ID_PROPERTY} ${key}`);
					if (!this.notesByKey.has(key)) this.notesByKey.set(key, file);
				}
				if (typeof textKey === 'string') {
					this.ids.set(file, `${TEXT_ID_PROPERTY} ${textKey}`);
					if (!this.textsByKey.has(textKey)) this.textsByKey.set(textKey, file);
				}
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
		/** The Managed Section, its screenshots saved for a note at `path`. */
		const sectionAt = async (path: string) => {
			const images = await this.images(note, path);
			this.check();
			return managedSection(note, server, images, this.renderer);
		};
		const { file, created } = await this.noteFor(
			this.notesByKey,
			ID_PROPERTY,
			HIGHLIGHTS_FOLDER,
			note,
			async (path) => `${await sectionAt(path)}\n`
		);

		let before = '';
		if (!created) {
			if (sectionBroken(await this.app.vault.read(file))) throw new Error(brokenMessage(file));
			const section = await sectionAt(file.path);
			const keep = this.settings.deletedHighlights === 'keep';
			before = await this.app.vault.read(file);
			await this.app.vault.process(file, (content) => updateNote(content, note, section, keep));
		}
		await this.setProperties(file, frontMatterFor(note, server));
		await this.link(note.key);
		const after = await this.app.vault.read(file);
		return {
			status: created ? 'created' : before === after ? 'unchanged' : 'updated',
			link: this.app.metadataCache.fileToLinktext(file, ''),
			highlights: changedHighlights(before, after)
		};
	}

	hasLibrary(key: string): boolean {
		return this.current(this.textsByKey, key) !== null;
	}

	async writeLibrary(note: SyncedNote): Promise<WriteOutcome> {
		this.check();
		const { server } = this.settings;
		const { file, created } = await this.noteFor(this.textsByKey, TEXT_ID_PROPERTY, LIBRARY_FOLDER, note, () =>
			withPlaceholder('', note, server)
		);
		const before = await this.app.vault.read(file);
		if (sectionBroken(before)) throw new Error(brokenMessage(file));
		this.check();
		await this.app.vault.process(file, (content) => withPlaceholder(content, note, server));
		await this.setProperties(file, libraryFrontMatter(note, server));
		await this.link(note.key);
		const after = await this.app.vault.read(file);
		return {
			status: created ? 'created' : before === after ? 'unchanged' : 'updated',
			link: this.app.metadataCache.fileToLinktext(file, ''),
			highlights: 0
		};
	}

	async hasText(key: string): Promise<boolean> {
		const file = this.current(this.textsByKey, key);
		return !!file && readTextSection(await this.app.vault.cachedRead(file))?.state === 'text';
	}

	async writeText(key: string, text: ItemText): Promise<void> {
		this.check();
		const file = this.current(this.textsByKey, key);
		if (!file) return;
		if (sectionBroken(await this.app.vault.read(file))) throw new Error(brokenMessage(file));
		const section = textSection(textOrLink(text, key, this.settings.server));
		await this.app.vault.process(file, (content) => replaceTextSection(content, section));
	}

	async removeLibrary(key: string): Promise<'updated' | 'unchanged'> {
		this.check();
		const file = this.current(this.textsByKey, key);
		if (!file) return 'unchanged';
		const before = await this.app.vault.read(file);
		const { frontmatter, contentStart } = getFrontMatterInfo(before);
		let properties: Record<string, unknown>;
		try {
			properties = record(parseYaml(frontmatter) as unknown);
		} catch {
			return 'unchanged';
		}
		// The metadata cache may be behind: a file that no longer carries the id is not ours to change.
		if (properties[TEXT_ID_PROPERTY] !== key) return 'unchanged';
		const remove = this.settings.deletedHighlights === 'remove';
		if (remove && nothingOfTheirs(before.slice(contentStart), properties)) {
			const note = this.current(this.notesByKey, key);
			if (note) {
				const link = this.linkTo(file, note);
				await this.app.fileManager.processFrontMatter(note, (frontMatter: Record<string, unknown>) => {
					if (frontMatter[FULL_TEXT_LINK] === link) delete frontMatter[FULL_TEXT_LINK];
				});
			}
			this.check();
			this.folders.get((file.parent?.path ?? '').toLowerCase())?.children.delete(file.name.toLowerCase());
			await this.app.fileManager.trashFile(file);
			this.textsByKey.delete(key);
			return 'updated';
		}
		await this.app.vault.process(file, withDeletedNotice);
		await this.app.fileManager.processFrontMatter(file, (frontMatter: Record<string, unknown>) => {
			if (ownStatus(frontMatter.status)) frontMatter.status = DELETED_STATUS;
			// Kept because they wrote in it: without its id no sync touches it again.
			if (remove) delete frontMatter[TEXT_ID_PROPERTY];
		});
		if (remove) this.textsByKey.delete(key);
		return (await this.app.vault.read(file)) === before ? 'unchanged' : 'updated';
	}

	/**
	 * The note with this id, else the one placed for it: adopted, or made with the id already in it, so a
	 * later step that fails never leaves a note the next sync cannot find.
	 */
	private async noteFor(
		known: Map<string, TFile>,
		property: string,
		folder: string,
		note: SyncedNote,
		body: (path: string) => string | Promise<string>
	): Promise<{ file: TFile; created: boolean }> {
		const found = this.current(known, note.key);
		if (found) return { file: found, created: false };
		const placed = await this.place(
			`${cleanFolder(this.settings.folder)}/${folder}`,
			this.renderer.name(note, this.settings.server),
			property,
			note.key
		);
		const file =
			placed.file ??
			(await this.create(placed.path, `---\n${property}: ${JSON.stringify(note.key)}\n---\n${await body(placed.path)}`));
		this.ids.set(file, `${property} ${note.key}`);
		known.set(note.key, file);
		return { file, created: !placed.file };
	}

	private async setProperties(file: TFile, owned: Record<string, unknown>): Promise<void> {
		await this.app.fileManager.processFrontMatter(file, (frontMatter: Record<string, unknown>) => {
			for (const [name, value] of Object.entries(owned)) {
				// `status` is a name people use themselves, so theirs is left as it is.
				if (name === 'status' && !ownStatus(frontMatter.status)) continue;
				if (value === undefined) delete frontMatter[name];
				else frontMatter[name] = value;
			}
		});
	}

	private linkTo(target: TFile, from: TFile): string {
		return `[[${this.app.metadataCache.fileToLinktext(target, from.path)}]]`;
	}

	/** Links an article's Highlight Note and Library Note to each other, once it has both. */
	private async link(key: string): Promise<void> {
		const note = this.current(this.notesByKey, key);
		const library = this.current(this.textsByKey, key);
		if (!note || !library) return;
		const set = async (file: TFile, name: string, value: string) =>
			this.app.fileManager.processFrontMatter(file, (frontMatter: Record<string, unknown>) => {
				const current: unknown = frontMatter[name];
				// Anything but a link is the user's.
				if (current === undefined || current === null || current === '' || String(current).startsWith('[[')) {
					frontMatter[name] = value;
				}
			});
		await set(note, FULL_TEXT_LINK, this.linkTo(library, note));
		await set(library, HIGHLIGHTS_LINK, this.linkTo(note, library));
	}

	private folderEntry(folder: TFolder): Folder {
		const at = folder.path.toLowerCase();
		let entry = this.folders.get(at);
		if (!entry) {
			entry = { folder, children: new Map(folder.children.map((child) => [child.name.toLowerCase(), child])) };
			this.folders.set(at, entry);
		}
		return entry;
	}

	/** The folder, made if needed, using one that differs only in case. */
	private async ensureFolder(path: string): Promise<Folder> {
		const known = this.folders.get(path.toLowerCase());
		if (known && this.app.vault.getAbstractFileByPath(known.folder.path) === known.folder) return known;
		let entry = this.folderEntry(this.app.vault.getRoot());
		for (const part of path.split('/')) {
			let child = entry.children.get(part.toLowerCase());
			if (!child) {
				child = await this.app.vault.createFolder(entry.folder.isRoot() ? part : `${entry.folder.path}/${part}`);
				entry.children.set(part.toLowerCase(), child);
			}
			if (!(child instanceof TFolder)) throw new Error(`"${child.path}" is a file, so the folder could not be made.`);
			entry = this.folderEntry(child);
		}
		return entry;
	}

	private async create(path: string, content: string): Promise<TFile> {
		const file = await this.app.vault.create(path, content);
		this.folders.get((file.parent?.path ?? '').toLowerCase())?.children.set(file.name.toLowerCase(), file);
		return file;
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
		const { folder, children } = await this.ensureFolder(normalizePath(folderPath));
		let found: TFile | null = null;
		const placed = await placeName(name, async (candidate) => {
			const entry = children.get(`${candidate}.md`.toLowerCase());
			if (!entry) return 'free';
			if (!(entry instanceof TFile)) return 'taken';
			const id = this.ids.get(entry);
			if (id !== undefined ? id !== `${property} ${key}` : (await this.idIn(entry, property)) !== key) return 'taken';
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
				const kind = type.split(';')[0].trim();
				const extension = Object.hasOwn(IMAGE_TYPES, kind) ? IMAGE_TYPES[kind] : 'png';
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
