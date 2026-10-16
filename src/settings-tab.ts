import { App, PluginSettingTab, Setting, normalizePath } from 'obsidian';
import type ReadMelioraPlugin from './main';
import { SYNC_INTERVALS, type DeletedHighlights } from './settings';

export class ReadMelioraSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: ReadMelioraPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const settings = this.plugin.settings;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Connection')
			.setDesc(
				settings.deviceKey
					? `Connected as "${settings.deviceName || 'this vault'}". Revoke it any time under Settings › Devices in ReadMeliora.`
					: 'Not connected. Pairing with a code from Settings › Devices in ReadMeliora is coming in the next version.'
			);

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
