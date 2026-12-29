// The life of a sync, the same for both plugins: one run at a time, what is said about it, and what happens
// to the pairing. `runSync` does the syncing; each plugin says where its state is and how to show things.
import { ApiError, type Client } from './client.ts';
import type { NoteFilter } from './filters.ts';
import { inertWriter } from './inert.ts';
import type { App } from './properties.ts';
import { startingOver, type SyncState } from './state.ts';
import { NOTHING_ON, dailyLine, failureLine, summary } from './summary.ts';
import { StopSync, pairingGuard, runSync, type Choices, type NoteWriter } from './sync.ts';

export interface SyncRequest {
	quiet: boolean;
	/** Fetch everything again and rewrite it. */
	resync?: boolean;
	/** Rewrite only this note. */
	only?: string;
}

/** The vault or graph a run is for. */
export interface SyncTarget {
	/** As it is now: it changes under a run when the user unpairs or pairs again. */
	state(): SyncState;
	save(changes: Partial<SyncState>): void | Promise<void>;
	/** Unpairs, after ReadMeliora stopped accepting the Device Key. */
	forget(): void | Promise<void>;
	/** Waits until its notes can be searched, where `target()` has not already. */
	ready?(): Promise<void>;
	client(): Client;
	/** `check` throws once nothing more may be written. */
	writer(client: Client, check: () => void): Promise<NoteWriter & { renderer: { error: string | null } }>;
	choices(): Choices & { filter: NoteFilter };
	/** Adds the line to today's daily note or journal, if that is turned on. */
	daily(line: string): Promise<void>;
}

export type Level = 'success' | 'warning' | 'error';

/** What the notes app calls things. */
export interface Words {
	place: 'vault' | 'graph';
	note: 'note' | 'page';
	daily: 'daily note' | 'journal';
}

export interface SyncHost {
	/** Which app the notes are for: each runs its own kinds of code. */
	app: App;
	words: Words;
	/** `long` is for what takes a while to read. */
	say(text: string, level: Level, long?: boolean): void;
	/** A run is under way, with `message` to show unless it is null. Returns what to do when it ends. */
	started(message: string | null): () => void;
	/** The vault or graph to sync, or null when none is open. */
	target(): SyncTarget | null | Promise<SyncTarget | null>;
}

export const connectFirst = (place: Words['place']): string => `connect this ${place} to your ReadMeliora account in the plugin settings first. An account is free.`;

export function createSession(host: SyncHost) {
	const { place, note, daily } = host.words;
	let busy = false;
	/** Paired, more turned on, or another graph opened during a run, so another follows it. */
	let followUp = false;
	let disconnected = false;

	function release(): void {
		busy = false;
		if (!followUp) return;
		followUp = false;
		void sync({ quiet: true });
	}

	async function sync({ quiet, resync = false, only }: SyncRequest): Promise<void> {
		if (busy) {
			if (!quiet) host.say('already syncing.', 'warning');
			return;
		}
		busy = true;
		let target: SyncTarget | null = null;
		/** The pairing this run works for. */
		let key = '';
		let ended: (() => void) | null = null;
		try {
			const here = await host.target();
			target = here;
			if (!here?.state().deviceKey) {
				if (!quiet) host.say(connectFirst(place), 'warning');
				return;
			}
			key = here.state().deviceKey;
			ended = host.started(quiet ? null : 'syncing…');
			await here.ready?.();
			// "Resync all" starts over, and stays started over if it is interrupted.
			if (resync && !only) await here.save(startingOver());
			key = here.state().deviceKey;
			if (!key) return;
			const stillPaired = pairingGuard(key, () => here.state().deviceKey);
			const client = here.client();
			const writer = await here.writer(client, stillPaired);
			const { cursor, pendingText, texts, scope, failed } = here.state();
			const result = await runSync({
				client,
				writer: inertWriter(host.app, writer),
				...here.choices(),
				cursor,
				pendingText,
				texts,
				scope,
				failed,
				refetchText: resync,
				only,
				manual: !quiet,
				save: async (progress) => {
					stillPaired();
					await here.save(progress);
				}
			});
			if (result.off) {
				if (!quiet) host.say(NOTHING_ON, 'warning');
				return;
			}
			if (writer.renderer.error) host.say(writer.renderer.error, 'warning', true);
			const failures = failureLine(result);
			if (failures && (!quiet || result.newFailures)) host.say(failures, 'warning', true);
			if (only) {
				if (failures) return;
				host.say(result.found ? `${note} resynced.` : `there is nothing to resync this ${note} with.`, 'success');
				return;
			}
			stillPaired();
			await here.save({ lastSyncAt: new Date().toISOString() });
			const line = dailyLine(result);
			// The notes themselves synced, so a problem here is only logged.
			if (line) await here.daily(line).catch((cause: unknown) => console.error(`ReadMeliora: could not write the ${daily}`, cause));
			if (!quiet || result.created) host.say(summary(result), 'success');
		} catch (cause) {
			if (target && target.state().deviceKey !== key) {
				// Unpaired or paired again meanwhile: nothing this run met is about the pairing there is now.
			} else if (target && cause instanceof ApiError && cause.status === 401) {
				// Revoked under Settings › Apps & devices. The notes stay; pairing again picks them back up.
				disconnected = true;
				await target.forget();
				host.say(`this ${place} was disconnected. Pair it again in the plugin settings to keep syncing.`, 'warning');
			} else if (!quiet) {
				const reason = cause instanceof Error ? cause.message : '';
				host.say(`sync ${cause instanceof StopSync ? 'stopped' : 'failed'}. ${reason}`.trim(), 'error');
			}
			console.error('ReadMeliora sync failed', cause);
		} finally {
			ended?.();
			release();
		}
	}

	/** Syncs now, or right after the run under way. */
	function soon(quiet: boolean): void {
		if (busy) followUp = true;
		else void sync({ quiet });
	}

	return {
		sync,
		soon,
		/** Call once a new pairing is saved: it syncs, and nothing is disconnected any more. */
		paired(): void {
			disconnected = false;
			soon(false);
		},
		/** Runs `work` with no sync beside it; false, without running it, while one is under way. */
		async alone(work: () => Promise<void>): Promise<boolean> {
			if (busy) return false;
			busy = true;
			try {
				await work();
			} finally {
				release();
			}
			return true;
		},
		/** Set when ReadMeliora stopped accepting the Device Key, until it pairs again. */
		get disconnected(): boolean {
			return disconnected;
		}
	};
}
