// The sync loop, the same for both plugins. The plugin supplies the writer that puts notes in place.
import { ApiError, type Client } from './client.ts';
import { matchesFilter, type NoteFilter } from './filters.ts';
import type { ItemText, PendingText, SyncedNote } from './types.ts';

/** Pages per sync at most; a first sync of a big library takes a few. */
export const MAX_PAGES = 200;

export interface WriteOutcome {
	status: 'created' | 'updated' | 'unchanged';
	/** What goes between [[ ]] to link the note. */
	link: string;
	/** Highlights that are new or changed. */
	highlights: number;
}

export interface NoteWriter {
	/** Whether the note is already in the vault or graph. */
	exists(key: string): boolean | Promise<boolean>;
	write(note: SyncedNote): Promise<WriteOutcome>;
	/** Saves an Item's full text beside its note. */
	writeText(key: string, text: ItemText): Promise<void>;
}

export interface Progress {
	cursor: string;
	pendingText: PendingText[];
}

export interface SyncOptions {
	client: Client;
	writer: NoteWriter;
	filter: NoteFilter;
	/** Where the last sync stopped; empty fetches everything. */
	cursor: string;
	pendingText: PendingText[];
	fullText: boolean;
	/** Fetch the full text of every note again ("Resync"). */
	refetchText?: boolean;
	/** Only this note is written, and no progress is saved. */
	only?: string;
	/** Called after each page, so an interrupted first sync picks up where it stopped. */
	save: (progress: Progress) => Promise<void>;
}

export interface SyncResult {
	created: number;
	updated: number;
	highlights: number;
	/** Links to the notes created or changed. */
	links: string[];
	/** With `only`: whether that note was in the feed. */
	found: boolean;
}

export async function runSync(options: SyncOptions): Promise<SyncResult> {
	const { client, writer, filter, only, save } = options;
	const result: SyncResult = { created: 0, updated: 0, highlights: 0, links: [], found: false };
	const pending = new Map(options.fullText ? options.pendingText.map((entry) => [entry.key, entry.path]) : []);
	const queued = () => [...pending].map(([key, path]) => ({ key, path }));
	let cursor = only ? '' : options.cursor;

	for (let page = 0; page < MAX_PAGES; page += 1) {
		const changes = await client.highlights(cursor);
		for (const note of changes.notes) {
			if (only && note.key !== only) continue;
			// The filter decides which notes are made; notes already there stay up to date.
			if (!(await writer.exists(note.key)) && !matchesFilter(note, filter)) continue;
			const outcome = await writer.write(note);
			result.found = true;
			if (outcome.status === 'created') result.created += 1;
			if (outcome.status === 'updated') result.updated += 1;
			if (outcome.status !== 'unchanged') {
				result.links.push(outcome.link);
				result.highlights += outcome.highlights;
			}
			if (options.fullText && note.textPath && (outcome.status === 'created' || options.refetchText)) {
				pending.set(note.key, note.textPath);
			}
		}
		cursor = changes.cursor;
		if (!only) await save({ cursor, pendingText: queued() });
		if (!changes.hasMore || (only && result.found)) break;
	}

	await fetchText(client, writer, pending, only);
	if (!only) await save({ cursor, pendingText: queued() });
	return result;
}

/** Fetches queued full texts until the daily allowance runs out; what is left is tried next sync. */
async function fetchText(client: Client, writer: NoteWriter, pending: Map<string, string>, only?: string): Promise<void> {
	for (const [key, path] of [...pending]) {
		if (only && key !== only) continue;
		let text: ItemText;
		try {
			text = await client.itemText(path);
		} catch (cause) {
			if (cause instanceof ApiError && cause.status === 401) throw cause;
			// Gone or not allowed: there is nothing to wait for.
			if (cause instanceof ApiError && (cause.status === 403 || cause.status === 404)) {
				pending.delete(key);
				continue;
			}
			// Over the allowance, offline or a server fault.
			return;
		}
		await writer.writeText(key, text);
		pending.delete(key);
	}
}
