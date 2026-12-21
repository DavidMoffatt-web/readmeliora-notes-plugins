// The sync loop, the same for both plugins. The plugin supplies the writer that puts notes in place.
import { ApiError, type Client } from './client.ts';
import { matchesFilter, type NoteFilter } from './filters.ts';
import type { FailedNote, ItemText, PendingText, SyncedNote, TextState } from './types.ts';

/** Pages per sync at most; a first sync of a big library takes a few. */
export const MAX_PAGES = 200;
/** Tries before a full text that keeps failing is given up. */
export const TEXT_TRIES = 3;
/** Full texts fetched between saves, so closing the app midway spends little of the daily allowance twice. */
export const TEXT_SAVE_EVERY = 10;
/** Tries before a note that cannot be written is only tried daily. */
export const NOTE_TRIES = 3;
export const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

/** Thrown by a writer when nothing more may be written, such as after a graph switch. */
export class StopSync extends Error {}

/** Throws once the Device Key is no longer the one the run started with: unpaired, or paired again. */
export function pairingGuard(started: string, current: () => string): () => void {
	return () => {
		if (current() !== started) throw new StopSync('The pairing changed during the sync.');
	};
}

/** Whether a failed note is tried again now. A time that cannot be read counts as long ago. */
export function retryDue(entry: FailedNote, manual: boolean, now: number): boolean {
	return manual || entry.tries < NOTE_TRIES || !(now - Date.parse(entry.triedAt) < RETRY_AFTER_MS);
}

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
	/** The keys a stored id may stand for, when the notes app changes keys; `only` is such an id. */
	keysFor?(id: string): string[];
}

export interface Progress {
	cursor: string;
	pendingText: PendingText[];
	texts: TextState[];
	failed: FailedNote[];
	/** Whether the notes from before full text was turned on have been gone through for theirs. */
	textBackfilled: boolean;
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
	/** False makes a sync with full text start over, so the notes already there get theirs. */
	textBackfilled?: boolean;
	/** Fetch the full text of every note again ("Resync"). */
	refetchText?: boolean;
	/** Only this note is fetched and written; the cursor stays where it is. */
	only?: string;
	/** The user started this sync, so every failed note is tried again. */
	manual?: boolean;
	/** Called after each page and every few full texts, so an interrupted sync picks up where it stopped. */
	save: (progress: Progress) => Promise<void>;
}

export interface SyncResult {
	created: number;
	updated: number;
	highlights: number;
	/** Links to the notes created or changed. */
	links: string[];
	/** Whether a note was written: with `only`, that one. */
	found: boolean;
	/** Notes that could not be written and will be tried again. */
	failed: number;
	/** Those of them that were not failing before. */
	newFailures: number;
	/** Why the first of them failed. */
	failure: string;
}

const stops = (cause: unknown) => cause instanceof StopSync || (cause instanceof ApiError && cause.status === 401);
/** Offline, timed out, or over the allowance. */
const unavailable = (cause: unknown) => cause instanceof ApiError && (cause.status === 429 || cause.status === 0);

export async function runSync(options: SyncOptions): Promise<SyncResult> {
	const { client, writer, filter, only, manual = false, save } = options;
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
	const pending = new Map(options.fullText ? options.pendingText.map((entry) => [entry.key, entry]) : []);
	const texts = new Map((options.texts ?? []).map((entry) => [entry.key, entry]));
	const before = new Map((options.failed ?? []).map((entry) => [entry.key, entry]));
	// The notes still to be written, and those of them that failed in this run.
	const failed = new Map(before);
	const failing = new Set<string>();
	let cursor = options.cursor;
	let textBackfilled = options.textBackfilled ?? false;
	if (!only) {
		if (options.fullText && !textBackfilled) cursor = '';
		// Saved with the first page; from there the cursor carries on, even after an interruption.
		textBackfilled = options.fullText;
	}
	const progress = (): Progress => ({
		cursor,
		// Resyncing one note without full text must not empty the queue.
		pendingText: only && !options.fullText ? options.pendingText : [...pending.values()],
		texts: [...texts.values()],
		failed: [...failed.values()],
		textBackfilled
	});

	const fail = (key: string, cause: unknown) => {
		console.error('ReadMeliora: could not write a note', key, cause);
		if (!failed.has(key)) result.newFailures += 1;
		// One try per sync, however often the feed sends the note.
		failed.set(key, { key, tries: (before.get(key)?.tries ?? 0) + 1, triedAt: new Date().toISOString() });
		failing.add(key);
		result.failure ||= cause instanceof Error ? cause.message : '';
	};
	const forget = (key: string) => {
		failed.delete(key);
		failing.delete(key);
	};

	const take = async (note: SyncedNote) => {
		let outcome: WriteOutcome;
		try {
			// The filter decides which notes are made; notes already there stay up to date.
			if (!(await writer.exists(note.key)) && !matchesFilter(note, filter)) return forget(note.key);
			outcome = await writer.write(note);
		} catch (cause) {
			if (stops(cause)) throw cause;
			return fail(note.key, cause);
		}
		forget(note.key);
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
			const wanted = !saved || options.refetchText || (version && saved.version !== version);
			const current = version && saved?.version === version && (await writer.hasText(note.key));
			const queued = pending.get(note.key);
			if (queued || (wanted && !current)) {
				const failures = queued && queued.version === version ? queued.failures : 0;
				pending.set(note.key, { key: note.key, path: note.textPath, version, failures });
			}
		}
	};

	/** The key whose full text may be fetched; null means any. */
	let textKey: string | null = null;
	if (only) {
		textKey = '';
		for (const key of writer.keysFor?.(only) ?? [only]) {
			const note = await client.note(key);
			if (!note) {
				forget(key);
				continue;
			}
			textKey = note.key;
			await take(note);
			break;
		}
	} else {
		const sent = new Set<string>();
		for (let page = 0; page < MAX_PAGES; page += 1) {
			const changes = await client.highlights(cursor);
			for (const note of changes.notes) {
				sent.add(note.key);
				await take(note);
			}
			cursor = changes.cursor;
			await save(progress());
			if (!changes.hasMore) break;
		}
		// Failed notes the feed did not send are asked for one by one; the feed is never rewound.
		for (const entry of before.values()) {
			if (sent.has(entry.key) || !retryDue(entry, manual, Date.now())) continue;
			let note: SyncedNote | null;
			try {
				note = await client.note(entry.key);
			} catch (cause) {
				if (stops(cause)) throw cause;
				// Over the allowance or offline: the others would fail too, and no try is counted.
				if (unavailable(cause)) break;
				fail(entry.key, cause);
				continue;
			}
			if (note) await take(note);
			else forget(entry.key);
		}
	}

	result.failed = failing.size;
	await fetchText(options, pending, texts, textKey, () => save(progress()));
	return result;
}

/**
 * Fetches queued full texts until the allowance or the connection runs out; what is left is tried next
 * sync. Saves every few texts and at the end, however it ends.
 */
async function fetchText(
	{ client, writer }: SyncOptions,
	pending: Map<string, PendingText>,
	texts: Map<string, TextState>,
	textKey: string | null,
	save: () => Promise<void>
): Promise<void> {
	let tried = 0;
	try {
		for (const [key, entry] of [...pending]) {
			if (textKey !== null && key !== textKey) continue;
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
				if (unavailable(cause)) return;
				console.warn('ReadMeliora: could not save a full text', key, cause);
				const failures = (entry.failures ?? 0) + 1;
				if (failures >= TEXT_TRIES) pending.delete(key);
				else pending.set(key, { ...entry, failures });
			}
			tried += 1;
			if (tried % TEXT_SAVE_EVERY === 0) await save();
		}
	} finally {
		await save();
	}
}
