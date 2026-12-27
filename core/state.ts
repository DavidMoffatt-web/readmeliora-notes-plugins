// What a vault or graph keeps about its pairing and its syncing, and how that is stored.
import { record } from './parse.ts';
import { packPendingText, packTexts, readFailed, readPendingText, readTexts } from './settings.ts';
import type { Progress } from './sync.ts';

export interface SyncState extends Progress {
	/** Device Key from pairing; empty when not connected. */
	deviceKey: string;
	/** The name shown under Settings › Apps & devices in ReadMeliora. */
	deviceName: string;
	/** When the last sync finished (ISO time); empty before the first sync. */
	lastSyncAt: string;
}

/** "Resync all": fetch everything again, forgetting what failed. */
export const startingOver = (): Partial<SyncState> => ({ cursor: '', failed: [] });

/** Everything about the notes synced so far, so the next sync goes through it all. */
const nothingSynced = () => ({ cursor: '', pendingText: [], texts: [], failed: [], scope: '' });

/** Logseq's "Reset", which deleted the pages. */
export const afterReset = (): Partial<SyncState> => ({ ...nothingSynced(), lastSyncAt: '' });

/** Unpaired, here or in ReadMeliora. When the last sync was is kept. */
export const forgottenPairing = (): Partial<SyncState> => ({ deviceKey: '', deviceName: '', ...nothingSynced() });

export const emptyState = (): SyncState => ({ deviceKey: '', deviceName: '', lastSyncAt: '', ...nothingSynced() });

/** A fresh cursor: the first sync sends every note, and adopts the ones already there by their id. */
export const newPairing = (deviceKey: string, deviceName: string): SyncState => ({ ...emptyState(), deviceKey, deviceName });

/** The stored state, each field checked. */
export function readState(value: unknown): SyncState {
	const stored = record(value);
	const text = (field: unknown) => (typeof field === 'string' ? field : '');
	return {
		deviceKey: text(stored.deviceKey),
		deviceName: text(stored.deviceName),
		cursor: text(stored.cursor),
		lastSyncAt: text(stored.lastSyncAt),
		pendingText: readPendingText(stored.pendingText),
		texts: readTexts(stored.texts),
		scope: text(stored.scope),
		failed: readFailed(stored.failed)
	};
}

/** The state, with whatever is held beside it, as stored: the per-Item lists are made small, as a library has thousands. */
export function packState<T extends SyncState>(state: T): { [K in keyof T]: unknown } {
	return { ...state, pendingText: packPendingText(state.pendingText), texts: packTexts(state.texts) };
}
