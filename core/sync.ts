// The sync loop, the same for both plugins. The plugin supplies the writer that puts notes in place.
import { ApiError, type Client } from './client.ts';
import { matchesFilter, matchesLabels, type NoteFilter } from './filters.ts';
import { textPathFor } from './library.ts';
import type { FailedNote, ItemText, PendingText, SyncedNote, TextState } from './types.ts';

/** Pages per sync at most; a first sync of a big library takes a few. */
export const MAX_PAGES = 200;
/** Tries before a full text that keeps failing is given up. */
export const TEXT_TRIES = 3;
/**
 * The longest full texts are fetched without saving, so closing the app midway spends little of the daily
 * allowance twice. By time, as a save writes the whole library's state.
 */
export const TEXT_SAVE_MS = 10_000;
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
	/** Whether the Highlight Note is already in the vault or graph. */
	exists(key: string): boolean | Promise<boolean>;
	/** Makes or updates the Highlight Note. */
	write(note: SyncedNote): Promise<WriteOutcome>;
	hasLibrary(key: string): boolean | Promise<boolean>;
	/** Makes the Library Note, or updates its properties. A text already there is left as it is. */
	writeLibrary(note: SyncedNote): Promise<WriteOutcome>;
	/** Deals with the Library Note of a deleted Item, as the "Deleted in ReadMeliora" setting says. */
	removeLibrary(key: string): Promise<'updated' | 'unchanged'>;
	/** Puts an Item's full text in its Library Note. */
	writeText(key: string, text: ItemText): Promise<void>;
	/** Whether the Library Note has its text. */
	hasText(key: string): boolean | Promise<boolean>;
	/** The keys a stored id may stand for, when the notes app changes keys; `only` is such an id. */
	keysFor?(id: string): string[];
}

export interface Progress {
	cursor: string;
	pendingText: PendingText[];
	texts: TextState[];
	failed: FailedNote[];
	/** What the notes already there have been gone through for: see `coverage`. */
	scope: string;
}

export interface Choices {
	/** Highlight Notes. */
	highlights: boolean;
	/** Library Notes for highlighted articles. */
	fullText: boolean;
	/** Library Notes for every Item. */
	allItems: boolean;
}

/** What a sync with these settings goes through, as words; "Sync all items" covers full text too. */
export function coverage({ highlights, fullText, allItems }: Choices): string {
	return [highlights && 'highlights', (fullText || allItems) && 'fullText', allItems && 'allItems'].filter(Boolean).join(' ');
}

/** Whether `now` covers something `stored` does not. */
export function widened(stored: string, now: string): boolean {
	const had = new Set(stored.split(' '));
	return now.split(' ').some((word) => word && !had.has(word));
}

export interface SyncOptions extends Choices {
	client: Client;
	writer: NoteWriter;
	filter: NoteFilter;
	/** Where the last sync stopped; empty fetches everything. */
	cursor: string;
	pendingText: PendingText[];
	texts?: TextState[];
	/** Notes that could not be written last time. */
	failed?: FailedNote[];
	/** Unknown or empty is nothing yet. */
	scope?: string;
	/** Fetch the full text of every note again ("Resync"). */
	refetchText?: boolean;
	/** Only this note is fetched and written; the cursor stays where it is. */
	only?: string;
	/** The user started this sync, so every failed note is tried again. */
	manual?: boolean;
	/** Called after each page and every few seconds of full texts, so an interrupted sync picks up where it stopped. */
	save: (progress: Progress) => Promise<void>;
	now?: () => number;
}

export interface SyncResult {
	/** Nothing is turned on, so nothing was done. */
	off: boolean;
	/** Highlight Notes and Library Notes made. */
	created: number;
	updated: number;
	highlights: number;
	/** Links to the notes created or changed, those of Items without Highlights left out. */
	links: string[];
	/** Whether a note was written: with `only`, that one. */
	found: boolean;
	/** Notes that could not be written and will be tried again. */
	failed: number;
	/** Those of them that were not failing before. */
	newFailures: number;
	/** Why the first of them failed. */
	failure: string;
	/** Full texts still to fetch. */
	waiting: number;
}

const stops = (cause: unknown) => cause instanceof StopSync || (cause instanceof ApiError && cause.status === 401);
/** Offline, timed out, or over the allowance. */
const unavailable = (cause: unknown) => cause instanceof ApiError && (cause.status === 429 || cause.status === 0);

export async function runSync(options: SyncOptions): Promise<SyncResult> {
	const { client, writer, filter, only, manual = false, save, highlights, allItems } = options;
	const library = options.fullText || allItems;
	const result: SyncResult = {
		off: !highlights && !library,
		created: 0,
		updated: 0,
		highlights: 0,
		links: [],
		found: false,
		failed: 0,
		newFailures: 0,
		failure: '',
		waiting: 0
	};
	if (result.off) return result;
	// Turned off, the queue is dropped; turning it on again goes through every note and fills it anew.
	const pending = new Map(library ? options.pendingText.map((entry) => [entry.key, entry]) : []);
	const texts = new Map((options.texts ?? []).map((entry) => [entry.key, entry]));
	const before = new Map((options.failed ?? []).map((entry) => [entry.key, entry]));
	// The notes still to be written, and those of them that failed in this run.
	const failed = new Map(before);
	const failing = new Set<string>();
	let cursor = options.cursor;
	let scope = options.scope ?? '';
	if (!only) {
		const covers = coverage(options);
		if (widened(scope, covers)) cursor = '';
		// Saved with the first page; from there the cursor carries on, even after an interruption.
		scope = covers;
		// Without "Sync all items", only the texts of highlighted articles are still wanted.
		if (!allItems) for (const [key, entry] of pending) if (!entry.highlighted) pending.delete(key);
	}
	const progress = (): Progress => ({
		cursor,
		// Resyncing one note without full text must not empty the queue.
		pendingText: only && !library ? options.pendingText : [...pending.values()],
		texts: [...texts.values()],
		failed: [...failed.values()],
		scope
	});

	const fail = (key: string, cause: unknown, removed: boolean) => {
		if (stops(cause)) throw cause;
		console.error('ReadMeliora: could not write a note', key, cause);
		if (!failed.has(key)) result.newFailures += 1;
		// One try per sync, however often the feed sends the note.
		const tries = (before.get(key)?.tries ?? 0) + 1;
		failed.set(key, { key, tries, triedAt: new Date().toISOString(), ...(removed ? { removed } : {}) });
		failing.add(key);
		result.failure ||= cause instanceof Error ? cause.message : '';
	};
	const forget = (key: string) => {
		failed.delete(key);
		failing.delete(key);
	};

	const count = (status: WriteOutcome['status']) => {
		result.found = true;
		if (status === 'created') result.created += 1;
		if (status === 'updated') result.updated += 1;
	};

	const takeHighlights = async (note: SyncedNote): Promise<string | null> => {
		// Made for an article that has Highlights; the filter decides which. One already there stays up to date.
		if (!(await writer.exists(note.key)) && !(note.highlights.length && matchesFilter(note, filter))) return null;
		const outcome = await writer.write(note);
		count(outcome.status);
		if (outcome.status === 'unchanged') return null;
		result.highlights += outcome.highlights;
		return outcome.link;
	};

	const queueText = async (note: SyncedNote, status: WriteOutcome['status']) => {
		const { key, textVersion: version } = note;
		if (!note.textPath) {
			pending.delete(key);
			return;
		}
		// A new note needs its text, whatever was fetched before.
		if (status === 'created') texts.delete(key);
		const saved = texts.get(key);
		const current =
			saved && (version ? saved.version === version : !options.refetchText) && (await writer.hasText(key));
		const queued = pending.get(key);
		if (!queued && current) return;
		const failures = queued && queued.version === version ? queued.failures : 0;
		pending.set(key, { key, version, failures, highlighted: note.highlights.length > 0 });
	};

	const removeFromLibrary = async (key: string) => {
		if ((await writer.removeLibrary(key)) === 'updated') count('updated');
		pending.delete(key);
		texts.delete(key);
	};

	const takeLibrary = async (note: SyncedNote): Promise<string | null> => {
		if (note.kind !== 'item') return null;
		const exists = await writer.hasLibrary(note.key);
		if (note.removed) {
			if (exists) await removeFromLibrary(note.key);
			pending.delete(note.key);
			return null;
		}
		const wanted = (allItems || note.highlights.length > 0) && matchesLabels(note, filter.labels);
		if (!exists && !wanted) return null;
		const outcome = await writer.writeLibrary(note);
		count(outcome.status);
		if (allItems || note.highlights.length) await queueText(note, outcome.status);
		return outcome.status !== 'unchanged' && note.highlights.length ? outcome.link : null;
	};

	const take = async (note: SyncedNote) => {
		let written = true;
		// Each on its own, so a Highlight Note that cannot be written does not hold back the Library Note.
		const attempt = async (work: (note: SyncedNote) => Promise<string | null>) => {
			try {
				return await work(note);
			} catch (cause) {
				written = false;
				fail(note.key, cause, note.removed);
				return null;
			}
		};
		const highlightLink = highlights ? await attempt(takeHighlights) : null;
		const libraryLink = library ? await attempt(takeLibrary) : null;
		// One link per article: its Library Note counts as part of its Highlight Note.
		const link = highlightLink ?? libraryLink;
		if (link !== null) result.links.push(link);
		if (written) forget(note.key);
	};

	/** The key whose full text may be fetched; null means any. */
	let textKey: string | null = null;
	if (only) {
		textKey = '';
		for (const key of writer.keysFor?.(only) ?? [only]) {
			const note = await client.note(key, allItems);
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
			const changes = await client.highlights(cursor, allItems);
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
				note = await client.note(entry.key, allItems);
			} catch (cause) {
				if (stops(cause)) throw cause;
				// Over the allowance or offline: the others would fail too, and no try is counted.
				if (unavailable(cause)) break;
				fail(entry.key, cause, entry.removed === true);
				continue;
			}
			if (note) {
				await take(note);
				continue;
			}
			try {
				if (entry.removed && library) await removeFromLibrary(entry.key);
				forget(entry.key);
			} catch (cause) {
				fail(entry.key, cause, true);
			}
		}
	}

	result.failed = failing.size;
	await fetchText(options, pending, texts, textKey, () => save(progress()));
	result.waiting = library ? pending.size : 0;
	return result;
}

/**
 * Fetches queued full texts until the allowance or the connection runs out; what is left is tried next
 * sync. Saves every few seconds and at the end, however it ends.
 */
async function fetchText(
	{ client, writer, now = Date.now }: SyncOptions,
	pending: Map<string, PendingText>,
	texts: Map<string, TextState>,
	textKey: string | null,
	save: () => Promise<void>
): Promise<void> {
	let savedAt = now();
	try {
		for (const [key, entry] of [...pending]) {
			if (textKey !== null && key !== textKey) continue;
			try {
				// Deleted by the user: it is made again, and its text queued, when the feed next sends it.
				if (!(await writer.hasLibrary(key))) {
					pending.delete(key);
					continue;
				}
				const saved = texts.get(key);
				const etag = saved && (await writer.hasText(key)) ? saved.etag : '';
				const answer = await client.itemText(textPathFor(key), etag);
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
				const failures = entry.failures + 1;
				if (failures >= TEXT_TRIES) pending.delete(key);
				else pending.set(key, { ...entry, failures });
			}
			if (now() - savedAt >= TEXT_SAVE_MS) {
				await save();
				savedAt = now();
			}
		}
	} finally {
		await save();
	}
}
