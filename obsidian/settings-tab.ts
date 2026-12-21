import { App, Notice, PluginSettingTab, Setting, normalizePath } from 'obsidian';
import { labelList } from '../core/filters.ts';
import { cleanFolder } from '../core/naming.ts';
import { DEFAULT_SERVER, SYNC_INTERVALS, cleanServer, pairingPage } from '../core/settings.ts';
import { DEFAULT_HEADER_TEMPLATE, DEFAULT_NAME_TEMPLATE, OBSIDIAN_HIGHLIGHT_TEMPLATE } from '../core/templates.ts';
import type ReadMelioraPlugin from './main.ts';

export class ReadMelioraSettingTab extends PluginSettingTab {
	private readonly plugin: ReadMelioraPlugin;
	/** Label names from ReadMeliora, once asked for. */
	private labels: string[] | null = null;

	constructor(app: App, plugin: ReadMelioraPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	/** Redraws the tab if it is open, e.g. after a sync, unless the user is typing in it. */
	refresh(): void {
		if (!this.containerEl.isShown()) return;
		// Redrawing would take the field, and the focus, from under them.
		const focused = this.containerEl.ownerDocument.activeElement;
		if (focused && this.containerEl.contains(focused) && focused.matches('input, textarea, select')) return;
		this.display();
	}

	private connected(containerEl: HTMLElement): void {
		const settings = this.plugin.settings;
		const last = settings.lastSyncAt ? `Last synced ${new Date(settings.lastSyncAt).toLocaleString()}.` : 'Not synced yet.';
		new Setting(containerEl)
			.setName('Connection')
			.setDesc(`Connected as "${settings.deviceName || 'this vault'}" to ${settings.server}. ${last}`)
			.addButton((button) => button.setButtonText('Sync now').setCta().onClick(() => void this.plugin.sync({ quiet: false })))
			.addButton((button) => button.setButtonText('Resync all').onClick(() => void this.plugin.sync({ quiet: false, resync: true })))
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
					? 'This vault was disconnected in ReadMeliora. Your notes are still here. Get a new code and pair again to keep them syncing.'
					: 'Not connected. Choose Get a code to open ReadMeliora in your browser, then enter the code here.'
			)
			// Read when pressed, so it follows the address below.
			.addButton((button) => button.setButtonText('Get a code').onClick(() => window.open(pairingPage(settings.server, 'obsidian'))))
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
					.setPlaceholder(DEFAULT_SERVER)
					.setValue(settings.server)
					.onChange(async (value) => {
						settings.server = cleanServer(value);
						await this.plugin.saveSettings();
					})
			);
	}

	private toggle(name: string, desc: string, value: boolean, change: (value: boolean) => void): void {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addToggle((toggle) =>
				toggle.setValue(value).onChange(async (next) => {
					change(next);
					await this.plugin.saveSettings();
				})
			);
	}

	private template(name: string, desc: string, value: string, fallback: string, change: (value: string) => void): void {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addTextArea((area) => {
				area.inputEl.rows = Math.min(14, Math.max(2, fallback.split('\n').length));
				area.inputEl.cols = 50;
				area
					.setPlaceholder(fallback)
					.setValue(value)
					.onChange(async (next) => {
						change(next);
						await this.plugin.saveSettings();
					});
			})
			.addExtraButton((button) =>
				button
					.setIcon('rotate-ccw')
					.setTooltip('Back to the default')
					.onClick(async () => {
						change('');
						await this.plugin.saveSettings();
						this.display();
					})
			);
	}

	/** Says that a changed filter only reaches earlier Items after a resync. */
	private filterNote(containerEl: HTMLElement): void {
		new Setting(containerEl)
			.setDesc('After changing what syncs, resync so Items you left out before are added. Notes already written stay.')
			.addButton((button) => button.setButtonText('Resync all').onClick(() => void this.plugin.sync({ quiet: false, resync: true })));
	}

	private filters(containerEl: HTMLElement): void {
		const settings = this.plugin.settings;
		new Setting(containerEl).setName('What syncs').setHeading();
		new Setting(containerEl)
			.setName('Only these labels')
			.setDesc('Label names separated by commas. Empty means everything.')
			.addText((text) =>
				text.setValue(settings.labelFilter.join(', ')).onChange(async (value) => {
					settings.labelFilter = labelList(value);
					await this.plugin.saveSettings();
				})
			)
			.addButton((button) =>
				button
					.setButtonText('Choose…')
					.setDisabled(!settings.deviceKey)
					.onClick(async () => {
						try {
							this.labels = (await this.plugin.client().labels()).map((label) => label.name);
							if (!this.labels.length) new Notice('ReadMeliora: you have no labels yet.');
						} catch (cause) {
							new Notice(`ReadMeliora: could not load your labels. ${cause instanceof Error ? cause.message : ''}`.trim());
						}
						this.display();
					})
			);
		for (const label of this.labels ?? []) {
			const chosen = (name: string) => name.toLowerCase() === label.toLowerCase();
			new Setting(containerEl).setName(label).addToggle((toggle) =>
				toggle.setValue(settings.labelFilter.some(chosen)).onChange(async (on) => {
					settings.labelFilter = settings.labelFilter.filter((name) => !chosen(name));
					if (on) settings.labelFilter.push(label);
					await this.plugin.saveSettings();
				})
			);
		}
		this.toggle('Only Items with notes', 'Leave out Items whose highlights have no notes.', settings.onlyWithNotes, (value) => (settings.onlyWithNotes = value));
		this.filterNote(containerEl);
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
						settings.folder = normalizePath(cleanFolder(value));
						await this.plugin.saveSettings();
					})
			);
		this.toggle(
			'Folders by type',
			'Put new notes in Articles, PDFs, Books, Videos, Emails, Web pages or Other inside the folder.',
			settings.typeFolders,
			(value) => (settings.typeFolders = value)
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
						settings.deletedHighlights = value === 'keep' ? 'keep' : 'remove';
						await this.plugin.saveSettings();
					})
			);

		this.filters(containerEl);

		this.toggle(
			'Full article text',
			'Save the whole article as a second note in the "Full text" folder, linked from the "full-text" property of its highlights note. Only for articles with highlights. Up to 1,000 a day; the rest follow on later days.',
			settings.fullText,
			(value) => {
				settings.fullText = value;
				// Now, so the texts do not wait for the timer.
				if (value && settings.deviceKey) void this.plugin.sync({ quiet: false });
			}
		);
		this.toggle(
			"Add syncs to today's daily note",
			'After a sync that changes something, add one line to today\'s daily note with links to the notes that changed. Uses the Daily notes core plugin.',
			settings.dailyNote,
			(value) => (settings.dailyNote = value)
		);

		new Setting(containerEl)
			.setName('Templates')
			.setDesc('Empty uses the default, shown in grey. Nunjucks (Jinja2 syntax); the variables are listed in the plugin\'s README. Run "Resync all" to apply a change to existing notes.')
			.setHeading();
		this.template('Note name', 'Names new notes.', settings.nameTemplate, DEFAULT_NAME_TEMPLATE, (value) => (settings.nameTemplate = value));
		this.template('Header', 'Text at the top of the synced section.', settings.headerTemplate, DEFAULT_HEADER_TEMPLATE, (value) => (settings.headerTemplate = value));
		this.template('Highlight', 'Each highlight.', settings.highlightTemplate, OBSIDIAN_HIGHLIGHT_TEMPLATE, (value) => (settings.highlightTemplate = value));
	}
}
