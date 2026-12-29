import { App, Notice, PluginSettingTab, Setting, normalizePath, requireApiVersion, type SettingDefinitionItem } from 'obsidian';
import { labelList } from '../core/filters.ts';
import { cleanFolder } from '../core/naming.ts';
import { ACCOUNT_NEEDED, DEFAULT_SERVER, FEEDBACK_EMAIL, SYNC_INTERVALS, cleanServer, pairingPage, signUpPage } from '../core/settings.ts';
import { DEFAULT_HEADER_TEMPLATE, DEFAULT_NAME_TEMPLATE, OBSIDIAN_HIGHLIGHT_TEMPLATE } from '../core/templates.ts';
import type ReadMelioraPlugin from './main.ts';

/** One setting, as Obsidian 1.13 and later want it to find it in their settings search. */
interface Row {
	name: string;
	desc?: string;
	searchable?: false;
	/** Reads the settings when it is called, as Obsidian keeps a row for later. */
	render: (setting: Setting) => void;
}

interface Section {
	heading?: string;
	rows: Row[];
}

export class ReadMelioraSettingTab extends PluginSettingTab {
	private readonly plugin: ReadMelioraPlugin;
	/** Label names from ReadMeliora, once asked for. */
	private labels: string[] | null = null;

	constructor(app: App, plugin: ReadMelioraPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	/** Redraws the tab, e.g. after a sync, unless the user is typing in it. */
	refresh(): void {
		// Obsidian 1.13 and later open the tab with the rows of the last update, so a closed one is updated too.
		if (!this.containerEl.isShown()) {
			if (requireApiVersion('1.13.0')) this.update();
			return;
		}
		// Redrawing would take the field, and the focus, from under them.
		const focused = this.containerEl.ownerDocument.activeElement;
		if (focused && this.containerEl.contains(focused) && focused.matches('input, textarea, select')) return;
		this.redraw();
	}

	/** What a refresh left alone while the user was typing. */
	hide(): void {
		super.hide();
		if (requireApiVersion('1.13.0')) this.update();
	}

	private redraw(): void {
		if (requireApiVersion('1.13.0')) this.update();
		else this.draw();
	}

	private connected(): Row {
		const settings = this.plugin.settings;
		const last = settings.lastSyncAt ? `Last synced ${new Date(settings.lastSyncAt).toLocaleString()}.` : 'Not synced yet.';
		return {
			name: 'Connection',
			desc: `Connected as "${settings.deviceName || 'this vault'}" to ${settings.server}. ${last}`,
			render: (setting) =>
				void setting
					.addButton((button) =>
						button
							.setButtonText('Sync now')
							.setCta()
							.onClick(() => void this.plugin.sync({ quiet: false }))
					)
					.addButton((button) =>
						button.setButtonText('Resync all').onClick(() => void this.plugin.sync({ quiet: false, resync: true }))
					)
					.addButton((button) =>
						button.setButtonText('Unpair').onClick(async () => {
							button.setDisabled(true);
							try {
								await this.plugin.unpair();
								new Notice('ReadMeliora: unpaired. Your notes stay in the vault.');
							} catch (cause) {
								new Notice(`ReadMeliora: could not unpair. ${cause instanceof Error ? cause.message : ''}`.trim());
							}
							this.redraw();
						})
					)
		};
	}

	private pairing(): Row[] {
		const settings = this.plugin.settings;
		let code = '';
		const account: Row = {
			name: 'ReadMeliora account',
			desc: ACCOUNT_NEEDED,
			render: (setting) =>
				void setting.addButton((button) =>
					button
						.setButtonText('Create account')
						.setCta()
						.onClick(() => window.open(signUpPage(settings.server)))
				)
		};
		return [
			// A vault that was connected before has one.
			...(this.plugin.disconnected ? [] : [account]),
			{
				name: 'Connection',
				desc: this.plugin.disconnected
					? 'This vault was disconnected in ReadMeliora. Your notes are still here. Get a new code and pair again to keep them syncing.'
					: 'Not connected. Once you have an account, choose Get a code to open ReadMeliora in your browser, then enter the code here.',
				render: (setting) =>
					void setting
						// Read when pressed, so it follows the address below.
						.addButton((button) =>
							button.setButtonText('Get a code').onClick(() => window.open(pairingPage(settings.server, 'obsidian')))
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
									this.redraw();
								})
						)
			},
			{
				name: 'ReadMeliora address',
				desc: 'Only change this to pair with a test server. It must start with https://.',
				render: (setting) =>
					void setting.addText((text) =>
						text
							.setPlaceholder(DEFAULT_SERVER)
							.setValue(settings.server)
							.onChange(async (value) => {
								settings.server = cleanServer(value);
								await this.plugin.saveSettings();
							})
					)
			}
		];
	}

	private toggle(name: string, desc: string, value: () => boolean, change: (value: boolean) => void): Row {
		return {
			name,
			desc,
			render: (setting) =>
				void setting.addToggle((toggle) =>
					toggle.setValue(value()).onChange(async (next) => {
						change(next);
						await this.plugin.saveSettings();
					})
				)
		};
	}

	/** The three choices of what goes into the vault. */
	private whatIsSaved(): Row[] {
		const settings = this.plugin.settings;
		const choice = (
			name: string,
			desc: string,
			value: () => boolean,
			disabled: () => boolean,
			change: (value: boolean) => void
		): Row => ({
			name,
			desc,
			render: (setting) =>
				void setting.addToggle((toggle) =>
					toggle
						.setValue(value())
						.setDisabled(disabled())
						.onChange(async (next) => {
							change(next);
							await this.plugin.saveSettings();
							// Now, so what was turned on does not wait for the timer.
							if (next && settings.deviceKey) this.plugin.syncSoon();
							this.redraw();
						})
				)
		});
		return [
			choice(
				'Highlights',
				'One note for each article with highlights, in the Highlights folder.',
				() => settings.highlights,
				() => false,
				(value) => (settings.highlights = value)
			),
			// "Sync all items" includes it, so it shows on; what was chosen is kept.
			choice(
				'Full text of highlighted articles',
				'Saves those articles in the Library folder.',
				() => settings.fullText || settings.allItems,
				() => settings.allItems,
				(value) => (settings.fullText = value)
			),
			choice(
				'Sync all items',
				'Saves everything in your Inbox, Library and Archive in the Library folder, with its text. Up to 1,000 texts a day; the rest follow on later days.',
				() => settings.allItems,
				() => false,
				(value) => (settings.allItems = value)
			)
		];
	}

	private template(name: string, desc: string, value: () => string, fallback: string, change: (value: string) => void): Row {
		return {
			name,
			desc,
			render: (setting) =>
				void setting
					.addTextArea((area) => {
						area.inputEl.rows = Math.min(14, Math.max(2, fallback.split('\n').length));
						area.inputEl.cols = 50;
						area.setPlaceholder(fallback)
							.setValue(value())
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
								this.redraw();
							})
					)
		};
	}

	/** Says that a changed filter only reaches earlier Items after a resync. */
	private filterNote(): Row {
		return {
			name: '',
			desc: 'After changing what syncs, resync so Items you left out before are added. Notes already written stay.',
			searchable: false,
			render: (setting) =>
				void setting.addButton((button) =>
					button.setButtonText('Resync all').onClick(() => void this.plugin.sync({ quiet: false, resync: true }))
				)
		};
	}

	private filters(): Section {
		const settings = this.plugin.settings;
		const rows: Row[] = [
			{
				name: 'Only these labels',
				desc: 'Label names separated by commas. Empty means everything.',
				render: (setting) =>
					void setting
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
										new Notice(
											`ReadMeliora: could not load your labels. ${cause instanceof Error ? cause.message : ''}`.trim()
										);
									}
									this.redraw();
								})
						)
			}
		];
		for (const label of this.labels ?? []) {
			const chosen = (name: string) => name.toLowerCase() === label.toLowerCase();
			rows.push({
				name: label,
				searchable: false,
				render: (setting) =>
					void setting.addToggle((toggle) =>
						toggle.setValue(settings.labelFilter.some(chosen)).onChange(async (on) => {
							settings.labelFilter = settings.labelFilter.filter((name) => !chosen(name));
							if (on) settings.labelFilter.push(label);
							await this.plugin.saveSettings();
						})
					)
			});
		}
		rows.push(
			this.toggle(
				'Only Items with notes',
				'Leave out Highlight notes whose highlights have no notes. Library notes are not affected.',
				() => settings.onlyWithNotes,
				(value) => (settings.onlyWithNotes = value)
			),
			this.filterNote(),
			this.toggle(
				"Add syncs to today's daily note",
				"After a sync that changes something, add one line to today's daily note with links to the notes that changed. Uses the Daily notes core plugin.",
				() => settings.dailyNote,
				(value) => (settings.dailyNote = value)
			)
		);
		return { heading: 'What syncs', rows };
	}

	private main(): Section {
		const settings = this.plugin.settings;
		const folder: Row = {
			name: 'Folder',
			desc: 'New notes are created in its Highlights and Library folders. Notes you move elsewhere keep syncing.',
			render: (setting) =>
				void setting.addText((text) =>
					text
						.setPlaceholder('ReadMeliora')
						.setValue(settings.folder)
						.onChange(async (value) => {
							settings.folder = normalizePath(cleanFolder(value));
							await this.plugin.saveSettings();
						})
				)
		};
		const automatic: Row = {
			name: 'Sync automatically',
			desc: 'Also syncs when Obsidian starts, and whenever you run "Sync now".',
			render: (setting) =>
				void setting.addDropdown((dropdown) => {
					for (const [minutes, label] of SYNC_INTERVALS) dropdown.addOption(String(minutes), label);
					dropdown.setValue(String(settings.syncMinutes)).onChange(async (value) => {
						settings.syncMinutes = Number(value);
						await this.plugin.saveSettings();
						this.plugin.scheduleSync();
					});
				})
		};
		const deleted: Row = {
			name: 'Deleted in ReadMeliora',
			desc: 'Remove takes a deleted highlight out of its note, and puts the Library note of a deleted article in the trash unless you have written in it. Keep leaves both: the highlight below the synced section, the Library note with the status "deleted".',
			render: (setting) =>
				void setting.addDropdown((dropdown) =>
					dropdown
						.addOption('remove', 'Remove')
						.addOption('keep', 'Keep')
						.setValue(settings.deletedHighlights)
						.onChange(async (value) => {
							settings.deletedHighlights = value === 'keep' ? 'keep' : 'remove';
							await this.plugin.saveSettings();
						})
				)
		};
		const connection = settings.deviceKey ? [this.connected()] : this.pairing();
		return { rows: [...connection, folder, ...this.whatIsSaved(), automatic, deleted] };
	}

	private templates(): Section {
		const settings = this.plugin.settings;
		return {
			heading: 'Templates',
			rows: [
				{
					name: '',
					desc: 'Empty uses the default, shown in grey. Nunjucks (Jinja2 syntax); the variables are listed in the plugin\'s README. Run "Resync all" to apply a change to existing notes.',
					searchable: false,
					render: () => undefined
				},
				this.template(
					'Note name',
					'Names new notes.',
					() => settings.nameTemplate,
					DEFAULT_NAME_TEMPLATE,
					(value) => (settings.nameTemplate = value)
				),
				this.template(
					'Header',
					'Text at the top of the synced section.',
					() => settings.headerTemplate,
					DEFAULT_HEADER_TEMPLATE,
					(value) => (settings.headerTemplate = value)
				),
				this.template(
					'Highlight',
					'Each highlight.',
					() => settings.highlightTemplate,
					OBSIDIAN_HIGHLIGHT_TEMPLATE,
					(value) => (settings.highlightTemplate = value)
				)
			]
		};
	}

	private sections(): Section[] {
		const feedback: Row = {
			name: 'Feedback',
			desc: `This plugin is in beta. Suggestions and bug reports are welcome: ${FEEDBACK_EMAIL}`,
			render: () => undefined
		};
		return [this.main(), this.filters(), this.templates(), { rows: [feedback] }];
	}

	/** Obsidian 1.13 and later draw the tab from this, and search it. */
	getSettingDefinitions(): SettingDefinitionItem[] {
		return this.sections().flatMap(({ heading, rows }): SettingDefinitionItem[] =>
			heading ? [{ type: 'group', heading, items: rows }] : rows
		);
	}

	/** Earlier versions call this instead. */
	display(): void {
		this.draw();
	}

	private draw(): void {
		this.containerEl.empty();
		for (const { heading, rows } of this.sections()) {
			if (heading) new Setting(this.containerEl).setName(heading).setHeading();
			for (const { name, desc, render } of rows) {
				const setting = new Setting(this.containerEl).setName(name);
				if (desc) setting.setDesc(desc);
				render(setting);
			}
		}
	}
}
