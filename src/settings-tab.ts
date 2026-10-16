import { App, Notice, PluginSettingTab, Setting, normalizePath } from 'obsidian';
import type ReadMelioraPlugin from './main';
import { DEFAULT_SETTINGS, SYNC_INTERVALS, type DeletedHighlights } from './settings';

export class ReadMelioraSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: ReadMelioraPlugin) {
		super(app, plugin);
	}

	/** Redraws the tab if it is open, e.g. after a sync. */
	refresh(): void {
		if (this.containerEl.isShown()) this.display();
	}

	private connected(containerEl: HTMLElement): void {
		const settings = this.plugin.settings;
		const last = settings.lastSyncAt ? `Last synced ${new Date(settings.lastSyncAt).toLocaleString()}.` : 'Not synced yet.';
		new Setting(containerEl)
			.setName('Connection')
			.setDesc(`Connected as "${settings.deviceName || 'this vault'}" to ${settings.server}. ${last}`)
			.addButton((button) => button.setButtonText('Sync now').setCta().onClick(() => void this.plugin.sync({ quiet: false })))
			.addButton((button) =>
				button.setButtonText('Unpair').onClick(async () => {
					button.setDisabled(true);
					try {
						await this.plugin.unpair();
						new Notice('ReadMeliora: unpaired. Your notes stay in the vault.');
					} catch (cause) {
						new Notice(`ReadMeliora: could not unpair. ${cause instanceof Error ? cause.message : ''}`.trim());
					}
					this.display();
				})
			);
	}

	private pairing(containerEl: HTMLElement): void {
		const settings = this.plugin.settings;
		let code = '';
		new Setting(containerEl)
			.setName('Connection')
			.setDesc(
				this.plugin.disconnected
					? 'This vault was disconnected in ReadMeliora. Your notes are still here; pair again to keep them syncing.'
					: 'Not connected. In ReadMeliora, open Settings › Devices, choose Get a pairing code, and enter the code here.'
			)
			.addText((text) => text.setPlaceholder('ABCD-EFGH').onChange((value) => (code = value.trim())))
			.addButton((button) =>
				button
					.setButtonText('Pair')
					.setCta()
					.onClick(async () => {
						if (!code) {
							new Notice('ReadMeliora: enter the pairing code first.');
							return;
						}
						button.setDisabled(true);
						try {
							await this.plugin.pair(code);
							new Notice('ReadMeliora: paired. Syncing your highlights…');
						} catch (cause) {
							new Notice(`ReadMeliora: ${cause instanceof Error ? cause.message : 'pairing failed.'}`);
						}
						this.display();
					})
			);

		new Setting(containerEl)
			.setName('ReadMeliora address')
			.setDesc('Only change this to pair with a test server.')
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_SETTINGS.server)
					.setValue(settings.server)
					.onChange(async (value) => {
						settings.server = value.trim().replace(/\/+$/, '') || DEFAULT_SETTINGS.server;
						await this.plugin.saveSettings();
					})
			);
	}

	display(): void {
		const { containerEl } = this;
		const settings = this.plugin.settings;
		containerEl.empty();

		if (settings.deviceKey) this.connected(containerEl);
		else this.pairing(containerEl);

		new Setting(containerEl)
			.setName('Folder')
			.setDesc('New highlight notes are created here. Notes you move elsewhere keep syncing.')
			.addText((text) =>
				text
					.setPlaceholder('ReadMeliora')
					.setValue(settings.folder)
					.onChange(async (value) => {
						settings.folder = normalizePath(value.trim() || 'ReadMeliora');
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Sync automatically')
			.setDesc('Also syncs when Obsidian starts, and whenever you run "Sync now".')
			.addDropdown((dropdown) => {
				for (const [minutes, label] of SYNC_INTERVALS) dropdown.addOption(String(minutes), label);
				dropdown.setValue(String(settings.syncMinutes)).onChange(async (value) => {
					settings.syncMinutes = Number(value);
					await this.plugin.saveSettings();
					this.plugin.scheduleSync();
				});
			});

		new Setting(containerEl)
			.setName('Highlights deleted in ReadMeliora')
			.setDesc('Keep moves the highlight below the synced section, where it is yours to edit or delete.')
			.addDropdown((dropdown) =>
				dropdown
					.addOption('remove', 'Remove from the note')
					.addOption('keep', 'Keep in the note')
					.setValue(settings.deletedHighlights)
					.onChange(async (value) => {
						settings.deletedHighlights = value as DeletedHighlights;
						await this.plugin.saveSettings();
					})
			);
	}
}
