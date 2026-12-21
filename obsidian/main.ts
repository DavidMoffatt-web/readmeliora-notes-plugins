import { Notice, Plugin, type TFile } from 'obsidian';
import { ApiError, createClient } from '../core/client.ts';
import { ID_PROPERTY, TEXT_ID_PROPERTY } from '../core/markdown.ts';
import { waitFor } from '../core/ready.ts';
import { NOTHING_ON, dailyLine, failureLine, summary } from '../core/summary.ts';
import { pairingGuard, runSync } from '../core/sync.ts';
import { appendToDailyNote } from './daily-note.ts';
import { obsidianHttp } from './http.ts';
import { DEFAULT_SETTINGS, readSettings, storedSettings, type ReadMelioraSettings } from './settings.ts';
import { ReadMelioraSettingTab } from './settings-tab.ts';
import { VaultWriter } from './vault-sync.ts';

interface SyncRequest {
	quiet: boolean;
	/** Fetch everything again and rewrite it. */
	resync?: boolean;
	/** Rewrite only this note. */
	only?: string;
}

export default class ReadMelioraPlugin extends Plugin {
	settings: ReadMelioraSettings = { ...DEFAULT_SETTINGS };
	/** Set when ReadMeliora stopped accepting this vault's Device Key, until it pairs again. */
	disconnected = false;
	private syncTimer: number | null = null;
	private syncing = false;
	/** Paired again, or more turned on, during a sync, so another follows it. */
	private followUp = false;
	/** Resolves once Obsidian has read the vault's properties, which finding notes by id needs. */
	private indexed: Promise<void> = Promise.resolve();
	private settingTab: ReadMelioraSettingTab | null = null;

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

	/** Pairs this vault with a Pairing Code from Settings › Devices, then runs a first sync. */
	async pair(code: string): Promise<void> {
		const name = `Obsidian: ${this.app.vault.getName()}`.slice(0, 60);
		const { deviceKey, device } = await createClient(obsidianHttp, this.settings.server).pair(code, name, 'obsidian');
		this.settings.deviceKey = deviceKey;
		this.settings.deviceName = device.name;
		// A fresh cursor: the first sync sends every note, and adopts the ones already in the vault by id.
		this.settings.cursor = '';
		this.settings.lastSyncAt = '';
		this.settings.pendingText = [];
		this.settings.texts = [];
		this.settings.failed = [];
		this.settings.scope = '';
		this.disconnected = false;
		await this.saveSettings();
		this.syncSoon();
	}

	/** Syncs now, or right after the sync that is running. */
	syncSoon(): void {
		if (this.syncing) this.followUp = true;
		else void this.sync({ quiet: false });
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
		this.settings.deviceKey = '';
		this.settings.deviceName = '';
		this.settings.cursor = '';
		this.settings.pendingText = [];
		this.settings.texts = [];
		this.settings.failed = [];
		this.settings.scope = '';
		await this.saveSettings();
	}

	async sync({ quiet, resync = false, only }: SyncRequest): Promise<void> {
		if (!this.settings.deviceKey) {
			if (!quiet) new Notice('ReadMeliora: connect this vault in the plugin settings first.');
			return;
		}
		if (this.syncing) {
			if (!quiet) new Notice('ReadMeliora: already syncing.');
			return;
		}
		this.syncing = true;
		const progress = quiet ? null : new Notice('ReadMeliora: syncing…', 0);
		// The pairing this run works for.
		let key = this.settings.deviceKey;
		try {
			await this.indexed;
			// "Resync all" starts over, and stays started over if it is interrupted.
			if (resync && !only) {
				this.settings.cursor = '';
				this.settings.failed = [];
				await this.saveSettings();
			}
			key = this.settings.deviceKey;
			if (!key) return;
			const stillPaired = pairingGuard(key, () => this.settings.deviceKey);
			const client = this.client();
			const writer = new VaultWriter(this.app, client, this.settings, stillPaired);
			const result = await runSync({
				client,
				writer,
				filter: { labels: this.settings.labelFilter, onlyWithNotes: this.settings.onlyWithNotes },
				cursor: this.settings.cursor,
				pendingText: this.settings.pendingText,
				texts: this.settings.texts,
				scope: this.settings.scope,
				failed: this.settings.failed,
				highlights: this.settings.highlights,
				fullText: this.settings.fullText,
				allItems: this.settings.allItems,
				refetchText: resync,
				only,
				manual: !quiet,
				save: async (progress) => {
					stillPaired();
					Object.assign(this.settings, progress);
					await this.saveSettings();
				}
			});
			if (result.off) {
				if (!quiet) new Notice(`ReadMeliora: ${NOTHING_ON}`);
				return;
			}
			if (writer.renderer.error) new Notice(`ReadMeliora: ${writer.renderer.error}`, 10_000);
			const failures = failureLine(result);
			if (failures && (!quiet || result.newFailures)) new Notice(`ReadMeliora: ${failures}`, 10_000);
			if (only) {
				if (failures) return;
				new Notice(result.found ? 'ReadMeliora: note resynced.' : 'ReadMeliora: there is nothing to resync this note with.');
				return;
			}
			stillPaired();
			this.settings.lastSyncAt = new Date().toISOString();
			await this.saveSettings();
			await this.noteInDaily(dailyLine(result));
			if (!quiet || result.created) new Notice(`ReadMeliora: ${summary(result)}`);
		} catch (cause) {
			if (this.settings.deviceKey !== key) {
				// Unpaired or paired again meanwhile: nothing this run met is about the pairing there is now.
			} else if (cause instanceof ApiError && cause.status === 401) {
				// Revoked under Settings › Devices. The notes stay; pairing again picks them back up.
				this.disconnected = true;
				await this.forgetDevice();
				new Notice('ReadMeliora: this vault was disconnected. Pair it again in the plugin settings to keep syncing.');
			} else if (!quiet) {
				new Notice(`ReadMeliora: sync failed. ${cause instanceof Error ? cause.message : ''}`.trim());
			}
			console.error('ReadMeliora sync failed', cause);
		} finally {
			progress?.hide();
			this.syncing = false;
			this.settingTab?.refresh();
			if (this.followUp) {
				this.followUp = false;
				void this.sync({ quiet: true });
			}
		}
	}

	private async noteInDaily(line: string | null): Promise<void> {
		if (!this.settings.dailyNote || !line) return;
		try {
			if (!(await appendToDailyNote(this.app, line))) {
				new Notice("ReadMeliora: turn on the Daily notes core plugin to add syncs to today's note.");
			}
		} catch (cause) {
			// The notes themselves synced.
			console.error('ReadMeliora: could not write the daily note', cause);
		}
	}
}
