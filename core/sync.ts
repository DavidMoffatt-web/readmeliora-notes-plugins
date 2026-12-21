// The sync loop, the same for both plugins. The plugin supplies the writer that puts notes in place.
import { ApiError, type Client } from './client.ts';
import { matchesFilter, type NoteFilter } from './filters.ts';
import type { FailedNote, ItemText, PendingText, SyncedNote, TextState } from './types.ts';

/** Pages per sync at most; a first sync of a big library takes a few. */
export const MAX_PAGES = 200;
/** Tries before a full text that keeps failing is given up. */
export const TEXT_TRIES = 3;

/** Thrown by a writer when nothing more may be written, such as after a graph switch. */
export class StopSync extends Error {}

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
	/** Whether the note's full text is saved and whole. */
	hasText(key: string): boolean | Promise<boolean>;
	/** A note's key as the notes app holds it, when that differs; `only` is given in this form. */
	idFor?(key: string): string;
}

export interface Progress {
	cursor: string;
	pendingText: PendingText[];
	texts: TextState[];
	failed: FailedNote[];
}

export interface SyncOptions {
	client: Client;
	writer: NoteWriter;
	filter: NoteFilter;
	/** Where the last sync stopped; empty fetches everything. */
	cursor: string;
	pendingText: PendingText[];
	texts?: TextState[];
	/** Notes that could not be written last time. */
	failed?: FailedNote[];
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
	/** Notes that could not be written and will be tried again. */
	failed: number;
	/** Those of them that were not failing before. */
	newFailures: number;
	/** Why the first of them failed. */
	failure: string;
}

const stops = (cause: unknown) => cause instanceof StopSync || (cause instanceof ApiError && cause.status === 401);

export async function runSync(options: SyncOptions): Promise<SyncResult> {
	const { client, writer, filter, only, save } = options;
	const result: SyncResult = {
		created: 0,
		updated: 0,
		highlights: 0,
		links: [],
		found: false,
		failed: 0,
		newFailures: 0,
		failure: ''
	};
	const idFor = (key: string) => writer.idFor?.(key) ?? key;
	const pending = new Map(options.fullText ? options.pendingText.map((entry) => [entry.key, entry]) : []);
	const texts = new Map((options.texts ?? []).map((entry) => [entry.key, entry]));
	// Failed notes not met again yet, and those that failed in this run, in the order met.
	const earlier = new Map((options.failed ?? []).map((entry) => [entry.key, entry]));
	const known = new Set(earlier.keys());
	const failed = new Map<string, FailedNote>();
	// Starting where the first failed note was sent gets it, and every later change, sent again.
	let cursor = only || !options.cursor ? '' : (options.failed?.[0]?.since ?? options.cursor);
	let complete = false;
	const progress = (): Progress => ({
		cursor,
		pendingText: [...pending.values()],
		texts: [...texts.values()],
		failed: [...failed.values(), ...(complete ? [] : earlier.values())]
	});

	for (let page = 0; page < MAX_PAGES; page += 1) {
		const since = cursor;
		const changes = await client.highlights(since);
		for (const note of changes.notes) {
			if (only && idFor(note.key) !== only) continue;
			earlier.delete(note.key);
			let outcome: WriteOutcome;
			try {
				// The filter decides which notes are made; notes already there stay up to date.
				if (!(await writer.exists(note.key)) && !matchesFilter(note, filter)) continue;
				outcome = await writer.write(note);
			} catch (cause) {
				if (stops(cause)) throw cause;
				console.error('ReadMeliora: could not write a note', note.key, cause);
				failed.set(note.key, { key: note.key, since });
				result.failure ||= cause instanceof Error ? cause.message : '';
				if (!known.has(note.key)) result.newFailures += 1;
				continue;
			}
			failed.delete(note.key);
			result.found = true;
			if (outcome.status === 'created') result.created += 1;
			if (outcome.status === 'updated') result.updated += 1;
			if (outcome.status !== 'unchanged') {
				result.links.push(outcome.link);
				result.highlights += outcome.highlights;
			}
			if (options.fullText && note.textPath && note.highlights.length) {
				// A new note needs its text and the link to it, whatever was fetched before.
				if (outcome.status === 'created') texts.delete(note.key);
				const version = note.textVersion;
				const saved = texts.get(note.key);
				const wanted =
					outcome.status === 'created' || options.refetchText || (version && saved && saved.version !== version);
				const current = version && saved?.version === version && (await writer.hasText(note.key));
				const queued = pending.get(note.key);
				if (queued || (wanted && !current)) {
					const failures = queued && queued.version === version ? queued.failures : 0;
					pending.set(note.key, { key: note.key, path: note.textPath, version, failures });
				}
			}
		}
		cursor = changes.cursor;
		complete = !changes.hasMore;
		if (!only) await save(progress());
		if (complete || (only && result.found)) break;
	}

	result.failed = failed.size;
	await fetchText(options, pending, texts);
	if (!only) await save(progress());
	return result;
}

/** Fetches queued full texts until the allowance or the connection runs out; what is left is tried next sync. */
async function fetchText(
	{ client, writer, only }: SyncOptions,
	pending: Map<string, PendingText>,
	texts: Map<string, TextState>
): Promise<void> {
	for (const [key, entry] of [...pending]) {
		if (only && (writer.idFor?.(key) ?? key) !== only) continue;
		try {
			const saved = texts.get(key);
			const etag = saved && (await writer.hasText(key)) ? saved.etag : '';
			const answer = await client.itemText(entry.path, etag);
			if (answer) {
				await writer.writeText(key, answer.text);
				const version = entry.version ?? '';
				// The text's version is its ETag, for when the browser may not read the header.
				texts.set(key, { key, version, etag: answer.etag || version });
			} else if (saved) {
				texts.set(key, { ...saved, version: entry.version ?? saved.version });
			}
			pending.delete(key);
		} catch (cause) {
			if (stops(cause)) throw cause;
			// Over the allowance or offline: every other text would fail too.
			if (cause instanceof ApiError && (cause.status === 429 || cause.status === 0)) return;
			console.warn('ReadMeliora: could not save a full text', key, cause);
			const failures = (entry.failures ?? 0) + 1;
			if (failures >= TEXT_TRIES) pending.delete(key);
			else pending.set(key, { ...entry, failures });
		}
	}
}
