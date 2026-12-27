import { Notice, Plugin, type TFile } from 'obsidian';
import { ApiError, createClient } from '../core/client.ts';
import { ID_PROPERTY, TEXT_ID_PROPERTY } from '../core/markdown.ts';
import { waitFor } from '../core/ready.ts';
import { connectFirst, createSession, type SyncRequest, type SyncTarget } from '../core/session.ts';
import { forgottenPairing, newPairing } from '../core/state.ts';
import { appendToDailyNote } from './daily-note.ts';
import { obsidianHttp } from './http.ts';
import { DEFAULT_SETTINGS, readSettings, storedSettings, type ReadMelioraSettings } from './settings.ts';
import { ReadMelioraSettingTab } from './settings-tab.ts';
import { VaultWriter } from './vault-sync.ts';

export default class ReadMelioraPlugin extends Plugin {
	settings: ReadMelioraSettings = { ...DEFAULT_SETTINGS };
	private syncTimer: number | null = null;
	/** Resolves once Obsidian has read the vault's properties, which finding notes by id needs. */
	private indexed: Promise<void> = Promise.resolve();
	private settingTab: ReadMelioraSettingTab | null = null;
	private readonly session = createSession({
		app: 'obsidian',
		words: { place: 'vault', note: 'note', daily: 'daily note' },
		say: (text, _level, long) => void new Notice(`ReadMeliora: ${text}`, long ? 10_000 : undefined),
		started: (message) => {
			const progress = message === null ? null : new Notice(`ReadMeliora: ${message}`, 0);
			return () => {
				progress?.hide();
				this.settingTab?.refresh();
			};
		},
		target: () => this.syncTarget
	});
	private readonly syncTarget: SyncTarget = {
		state: () => this.settings,
		save: async (changes) => {
			Object.assign(this.settings, changes);
			await this.saveSettings();
		},
		forget: () => this.forgetDevice(),
		ready: () => this.indexed,
		client: () => this.client(),
		writer: async (client, check) => new VaultWriter(this.app, client, this.settings, check),
		choices: () => ({
			filter: { labels: this.settings.labelFilter, onlyWithNotes: this.settings.onlyWithNotes },
			highlights: this.settings.highlights,
			fullText: this.settings.fullText,
			allItems: this.settings.allItems
		}),
		daily: async (line) => {
			if (!this.settings.dailyNote) return;
			if (!(await appendToDailyNote(this.app, line))) {
				new Notice("ReadMeliora: turn on the Daily notes core plugin to add syncs to today's note.");
			}
		}
	};

	/** Set when ReadMeliora stopped accepting this vault's Device Key, until it pairs again. */
	get disconnected(): boolean {
		return this.session.disconnected;
	}

	async onload(): Promise<void> {
		await this.loadSettings();
		this.settingTab = new ReadMelioraSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		this.addRibbonIcon('refresh-cw', 'Sync ReadMeliora now', () => void this.sync({ quiet: false }));
		this.addCommand({
			id: 'sync-now',
			name: 'Sync now',
			callback: () => this.sync({ quiet: false })
		});
		this.addCommand({
			id: 'resync-note',
			name: 'Resync this note',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				const key = file ? this.noteKey(file) : null;
				if (!key) return false;
				if (!checking) void this.sync({ quiet: false, resync: true, only: key });
				return true;
			}
		});
		this.addCommand({
			id: 'resync-all',
			name: 'Resync all',
			callback: () => this.sync({ quiet: false, resync: true })
		});
		this.indexed = this.whenIndexed();
		this.app.workspace.onLayoutReady(() => {
			void this.sync({ quiet: true });
			this.scheduleSync();
		});
	}

	private whenIndexed(): Promise<void> {
		const cache = this.app.metadataCache;
		let resolved = false;
		// Listened for from the start: it may fire before the layout is ready.
		this.registerEvent(cache.on('resolved', () => (resolved = true)));
		return new Promise((done) => {
			this.app.workspace.onLayoutReady(() => {
				done(
					waitFor(
						// Turned on after startup, the event may not come again, but every note has its links.
						() => resolved || this.app.vault.getMarkdownFiles().every((file) => file.path in cache.resolvedLinks),
						(ready) => {
							const ref = cache.on('resolved', ready);
							return () => cache.offref(ref);
						},
						30_000
					)
				);
			});
		});
	}

	onunload(): void {
		this.clearSyncTimer();
	}

	/** The ReadMeliora note a file belongs to: a Highlight Note or a Library Note. */
	private noteKey(file: TFile): string | null {
		const frontMatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
		const key: unknown = frontMatter?.[ID_PROPERTY] ?? frontMatter?.[TEXT_ID_PROPERTY];
		return typeof key === 'string' ? key : null;
	}

	async loadSettings(): Promise<void> {
		this.settings = readSettings(await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(storedSettings(this.settings));
	}

	/** Restarts the automatic sync timer from the current interval setting. */
	scheduleSync(): void {
		this.clearSyncTimer();
		if (this.settings.syncMinutes <= 0) return;
		this.syncTimer = window.setInterval(() => void this.sync({ quiet: true }), this.settings.syncMinutes * 60_000);
		this.registerInterval(this.syncTimer);
	}

	private clearSyncTimer(): void {
		if (this.syncTimer !== null) window.clearInterval(this.syncTimer);
		this.syncTimer = null;
	}

	client() {
		return createClient(obsidianHttp, this.settings.server, this.settings.deviceKey);
	}

	/** Pairs this vault with a Pairing Code from Settings › Apps & devices, then runs a first sync. */
	async pair(code: string): Promise<void> {
		const name = `Obsidian: ${this.app.vault.getName()}`.slice(0, 60);
		const { deviceKey, device } = await createClient(obsidianHttp, this.settings.server).pair(code, name, 'obsidian');
		Object.assign(this.settings, newPairing(deviceKey, device.name));
		await this.saveSettings();
		this.session.paired();
	}

	/** Syncs now, or right after the sync that is running. */
	syncSoon(): void {
		this.session.soon(false);
	}

	/** Unpairs from the vault's side. Notes stay; syncing stops. */
	async unpair(): Promise<void> {
		try {
			await this.client().unpair();
		} catch (cause) {
			// Already revoked in ReadMeliora: forget the key anyway.
			if (!(cause instanceof ApiError && cause.status === 401)) throw cause;
		}
		await this.forgetDevice();
	}

	private async forgetDevice(): Promise<void> {
		Object.assign(this.settings, forgottenPairing());
		await this.saveSettings();
	}

	async sync(request: SyncRequest): Promise<void> {
		// Said even while another sync runs.
		if (!this.settings.deviceKey) {
			if (!request.quiet) new Notice(`ReadMeliora: ${connectFirst('vault')}`);
			return;
		}
		await this.session.sync(request);
	}
}
