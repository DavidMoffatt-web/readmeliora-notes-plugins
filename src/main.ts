import { Notice, Plugin } from 'obsidian';
import { DEFAULT_SETTINGS, type ReadMelioraSettings } from './settings';
import { ReadMelioraSettingTab } from './settings-tab';

export default class ReadMelioraPlugin extends Plugin {
	settings: ReadMelioraSettings = { ...DEFAULT_SETTINGS };
	private syncTimer: number | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new ReadMelioraSettingTab(this.app, this));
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

	async sync({ quiet }: { quiet: boolean }): Promise<void> {
		if (!this.settings.deviceKey) {
			if (!quiet) new Notice('ReadMeliora: connect this vault in the plugin settings first.');
			return;
		}
		// Fetching changes and writing Highlight Notes comes with the server's changes endpoint.
		if (!quiet) new Notice('ReadMeliora: sync is not available yet.');
	}
}
