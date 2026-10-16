import { Notice, Plugin } from 'obsidian';
import { ApiError, pair, unpair } from './api';
import { DEFAULT_SETTINGS, type ReadMelioraSettings } from './settings';
import { ReadMelioraSettingTab } from './settings-tab';
import { VaultSync } from './sync';

export default class ReadMelioraPlugin extends Plugin {
	settings: ReadMelioraSettings = { ...DEFAULT_SETTINGS };
	/** Set when ReadMeliora stopped accepting this vault's Device Key, until it pairs again. */
	disconnected = false;
	private syncTimer: number | null = null;
	private syncing = false;
	private settingTab: ReadMelioraSettingTab | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.settingTab = new ReadMelioraSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		this.addCommand({
			id: 'sync-now',
			name: 'Sync now',
			callback: () => this.sync({ quiet: false })
		});
		this.app.workspace.onLayoutReady(() => {
			void this.sync({ quiet: true });
			this.scheduleSync();
		});
	}

	onunload(): void {
		this.clearSyncTimer();
	}

	async loadSettings(): Promise<void> {
		this.settings = { ...DEFAULT_SETTINGS, ...(await this.loadData()) };
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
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

	/** Pairs this vault with a Pairing Code from Settings › Devices, then runs a first sync. */
	async pair(code: string): Promise<void> {
		const name = `Obsidian: ${this.app.vault.getName()}`.slice(0, 60);
		const { deviceKey, device } = await pair(this.settings.server, code, name);
		this.settings.deviceKey = deviceKey;
		this.settings.deviceName = device.name;
		// A fresh cursor: the first sync sends every note, and adopts the ones already in the vault by id.
		this.settings.cursor = '';
		this.settings.lastSyncAt = '';
		this.disconnected = false;
		await this.saveSettings();
		void this.sync({ quiet: false });
	}

	/** Unpairs from the vault's side. Notes stay; syncing stops. */
	async unpair(): Promise<void> {
		try {
			await unpair(this.settings.server, this.settings.deviceKey);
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
		await this.saveSettings();
	}

	async sync({ quiet }: { quiet: boolean }): Promise<void> {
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
		try {
			const run = new VaultSync(this.app, this.settings, async (cursor) => {
				this.settings.cursor = cursor;
				await this.saveSettings();
			});
			const { created, updated } = await run.run();
			this.settings.lastSyncAt = new Date().toISOString();
			await this.saveSettings();
			if (!quiet || created) new Notice(`ReadMeliora: ${summary(created, updated)}`);
		} catch (cause) {
			if (cause instanceof ApiError && cause.status === 401) {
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
		}
	}
}

function summary(created: number, updated: number): string {
	if (!created && !updated) return 'up to date.';
	const parts = [];
	if (created) parts.push(`${created} new ${created === 1 ? 'note' : 'notes'}`);
	if (updated) parts.push(`${updated} updated`);
	return `${parts.join(', ')}.`;
}
