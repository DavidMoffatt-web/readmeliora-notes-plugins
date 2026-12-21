// Settings both plugins share, and reading what they stored.
import { record } from './parse.ts';
import type { FailedNote, PendingText, TextState } from './types.ts';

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

export function readPendingText(value: unknown): PendingText[] {
	return entries(value)
		.map((entry) => ({
			key: text(entry.key),
			path: text(entry.path),
			version: text(entry.version) || null,
			failures: typeof entry.failures === 'number' ? entry.failures : 0
		}))
		.filter((entry) => entry.key && entry.path);
}

export function readTexts(value: unknown): TextState[] {
	return entries(value)
		.map((entry) => ({ key: text(entry.key), version: text(entry.version), etag: text(entry.etag) }))
		.filter((entry) => entry.key);
}

export function readFailed(value: unknown): FailedNote[] {
	return entries(value)
		.map((entry) => ({
			key: text(entry.key),
			// 0.3.0 entries held a cursor instead, so they are due at once.
			tries: typeof entry.tries === 'number' ? entry.tries : 0,
			triedAt: text(entry.triedAt)
		}))
		.filter((entry) => entry.key);
}

/** The page that gives a pairing code, opened from the plugin. ReadMeliora asks for a log in first if it has to. */
export const pairingPage = (server: string, app: 'obsidian' | 'logseq'): string => `${server}/app/settings/devices?pair=${app}`;
