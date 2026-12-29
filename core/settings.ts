// Settings both plugins share, and reading what they stored.
import { record } from './parse.ts';
import type { FailedNote, PendingText, TextState } from './types.ts';

export const FEEDBACK_EMAIL = 'support@readmeliora.com';
export const DEFAULT_SERVER = 'https://readmeliora.com';

export const SYNC_INTERVALS: [number, string][] = [
	[0, 'Off'],
	[5, 'Every 5 minutes'],
	[15, 'Every 15 minutes'],
	[30, 'Every 30 minutes'],
	[60, 'Every hour'],
	[180, 'Every 3 hours'],
	[300, 'Every 5 hours']
];

export function cleanServer(value: string): string {
	return value.trim().replace(/\/+$/, '') || DEFAULT_SERVER;
}

/** A stored template; the default's own text is stored as '', so a later default reaches it. */
export function templateSetting(stored: unknown, fallback: string): string {
	return typeof stored === 'string' && stored.trim() !== fallback.trim() ? stored : '';
}

const entries = (value: unknown) => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

// A library has thousands of Items and this is saved often, so each is a short list: the Item's id (its
// key without `item:`) first.
const ITEM = 'item:';
const rows = (value: unknown): unknown[][] => (Array.isArray(value) ? value.filter((row): row is unknown[] => Array.isArray(row)) : []);

export function packPendingText(pending: PendingText[]): (string | number)[][] {
	return pending.map((entry) => [entry.key.slice(ITEM.length), entry.version ?? '', entry.failures, entry.highlighted ? 1 : 0]);
}

export function readPendingText(value: unknown): PendingText[] {
	return rows(value)
		.filter(([id]) => text(id))
		.map(([id, version, failures, highlighted]) => ({
			key: ITEM + text(id),
			version: text(version) || null,
			failures: typeof failures === 'number' ? failures : 0,
			highlighted: highlighted === 1
		}));
}

/** The ETag is left out when it is the version, as it usually is. */
export function packTexts(texts: TextState[]): string[][] {
	return texts.map(({ key, version, etag }) => {
		const id = key.slice(ITEM.length);
		return etag === version ? [id, version] : [id, version, etag];
	});
}

export function readTexts(value: unknown): TextState[] {
	return rows(value)
		.filter(([id]) => text(id))
		.map(([id, version, etag]) => ({
			key: ITEM + text(id),
			version: text(version),
			etag: typeof etag === 'string' ? etag : text(version)
		}));
}

export function readFailed(value: unknown): FailedNote[] {
	return entries(value)
		.map((entry) => ({
			key: text(entry.key),
			// 0.3.0 entries held a cursor instead, so they are due at once.
			tries: typeof entry.tries === 'number' ? entry.tries : 0,
			triedAt: text(entry.triedAt),
			...(entry.removed === true ? { removed: true } : {})
		}))
		.filter((entry) => entry.key);
}

/** The page that gives a pairing code, opened from the plugin. ReadMeliora asks for a log in first if it has to. */
export const pairingPage = (server: string, app: 'obsidian' | 'logseq'): string => `${server}/app/settings/devices?pair=${app}`;

/** The page that makes a ReadMeliora account, opened from the plugin. */
export const signUpPage = (server: string): string => `${server}/signup`;

/** For people who find the plugin before they know ReadMeliora. */
export const ACCOUNT_NEEDED = 'ReadMeliora is a separate read-later app, and this plugin syncs what you save and highlight there. You need an account, which is free.';
