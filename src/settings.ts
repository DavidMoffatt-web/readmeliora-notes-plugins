/** What happens to a Highlight in the vault after it is deleted in ReadMeliora. */
export type DeletedHighlights = 'remove' | 'keep';

export interface ReadMelioraSettings {
	/** ReadMeliora address, without a trailing slash. */
	server: string;
	/** Device Key from pairing; empty when the vault is not connected. */
	deviceKey: string;
	/** Name this vault shows under Settings › Devices in ReadMeliora. */
	deviceName: string;
	/** Folder that new Highlight Notes are created in. */
	folder: string;
	/** Minutes between automatic syncs; 0 turns automatic sync off. */
	syncMinutes: number;
	deletedHighlights: DeletedHighlights;
	/** Where the last sync stopped, from the server; empty before the first sync. */
	cursor: string;
	/** When the last sync finished (ISO time); empty before the first sync. */
	lastSyncAt: string;
}

export const DEFAULT_SETTINGS: ReadMelioraSettings = {
	server: 'https://readmeliora.com',
	deviceKey: '',
	deviceName: '',
	folder: 'ReadMeliora',
	syncMinutes: 30,
	deletedHighlights: 'remove',
	cursor: '',
	lastSyncAt: ''
};

export const SYNC_INTERVALS: [number, string][] = [
	[0, 'Off'],
	[5, 'Every 5 minutes'],
	[15, 'Every 15 minutes'],
	[30, 'Every 30 minutes'],
	[60, 'Every hour'],
	[180, 'Every 3 hours'],
	[300, 'Every 5 hours']
];
