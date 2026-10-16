import { TFile, TFolder, normalizePath, type App } from 'obsidian';
import { download, highlightChanges, type SyncedNote } from './api';
import { ID_PROPERTY, fileNameFor, frontMatterFor, managedSection, updateNote } from './notes';
import type { ReadMelioraSettings } from './settings';

/** Pages per sync at most; a first sync of a big library takes a few. */
const MAX_PAGES = 200;

export interface SyncResult {
	created: number;
	updated: number;
}

const IMAGE_PREFIX = 'readmeliora-';

const IMAGE_TYPES: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'image/gif': 'gif'
};

/** Pulls every Highlight Note that changed since the last sync and writes it into the vault. */
export class VaultSync {
	private notesByKey = new Map<string, TFile>();
	/** Screenshots already saved, by Highlight id. */
	private imagesById = new Map<string, TFile>();

	constructor(
		private app: App,
		private settings: ReadMelioraSettings,
		private saveCursor: (cursor: string) => Promise<void>
	) {}

	async run(): Promise<SyncResult> {
		this.indexNotes();
		const result: SyncResult = { created: 0, updated: 0 };
		let cursor = this.settings.cursor;
		for (let page = 0; page < MAX_PAGES; page += 1) {
			const changes = await highlightChanges(this.settings.server, this.settings.deviceKey, cursor);
			for (const note of changes.notes) {
				if (await this.write(note)) result.created += 1;
				else result.updated += 1;
			}
			cursor = changes.cursor;
			// Saved after each page, so an interrupted first sync picks up where it stopped.
			await this.saveCursor(cursor);
			if (!changes.hasMore) break;
		}
		return result;
	}

	/** Finds the vault's Highlight Notes by their ReadMeliora id, wherever the user moved them, and saved screenshots. */
	private indexNotes(): void {
		this.notesByKey.clear();
		this.imagesById.clear();
		for (const file of this.app.vault.getFiles()) {
			if (file.extension === 'md') {
				const key = this.app.metadataCache.getFileCache(file)?.frontmatter?.[ID_PROPERTY];
				if (typeof key === 'string' && !this.notesByKey.has(key)) this.notesByKey.set(key, file);
			} else if (file.basename.startsWith(IMAGE_PREFIX)) {
				this.imagesById.set(file.basename.slice(IMAGE_PREFIX.length, IMAGE_PREFIX.length + 36), file);
			}
		}
	}

	/** Writes one Highlight Note; true when it was new. */
	private async write(note: SyncedNote): Promise<boolean> {
		const existing = this.notesByKey.get(note.key);
		const file = existing && this.app.vault.getAbstractFileByPath(existing.path) instanceof TFile ? existing : null;
		const path = file?.path ?? (await this.newPath(note.title));
		const images = await this.images(note, path);
		const section = managedSection(note, this.settings.server, images);

		let target: TFile;
		if (file) {
			const keep = this.settings.deletedHighlights === 'keep';
			await this.app.vault.process(file, (content) => updateNote(content, note, section, keep));
			target = file;
		} else {
			target = await this.app.vault.create(path, `${section}\n`);
			this.notesByKey.set(note.key, target);
		}
		const owned = frontMatterFor(note, this.settings.server);
		await this.app.fileManager.processFrontMatter(target, (frontMatter: Record<string, unknown>) => {
			for (const [name, value] of Object.entries(owned)) {
				if (value === undefined) delete frontMatter[name];
				else frontMatter[name] = value;
			}
		});
		return !file;
	}

	/** A free path for a new note in the configured folder, named from its title. */
	private async newPath(title: string): Promise<string> {
		const folder = normalizePath(this.settings.folder || 'ReadMeliora');
		if (!(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder)) await this.app.vault.createFolder(folder);
		const name = fileNameFor(title);
		for (let n = 1; ; n += 1) {
			const path = normalizePath(`${folder}/${n === 1 ? name : `${name} ${n}`}.md`);
			if (!this.app.vault.getAbstractFileByPath(path)) return path;
		}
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
				const { bytes, type } = await download(this.settings.server, this.settings.deviceKey, highlight.image);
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
