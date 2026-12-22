// The ReadMeliora API, over whatever HTTP function the notes app offers.
import { apiPath, parseItemText, parseLabels, parsePairing, parseSyncPage, record } from './parse.ts';
import type { ItemText, Label, PairedDevice, SyncPage, SyncedNote } from './types.ts';

export interface HttpRequest {
	url: string;
	method: 'GET' | 'POST' | 'DELETE';
	headers: Record<string, string>;
	body?: string;
}

export interface HttpResponse {
	status: number;
	/** The parsed body; undefined when it is not JSON. */
	json: unknown;
	arrayBuffer: ArrayBuffer;
	headers: Record<string, string>;
}

/** Rejects only when the server could not be reached; an error status is an answer. */
export type Http = (request: HttpRequest) => Promise<HttpResponse>;

export type Model = 'obsidian' | 'logseq';

/** How long a request may take; a hung one would otherwise leave the sync running until restart. */
export const TIMEOUT_MS = 2 * 60 * 1000;

async function withTimeout<T>(work: Promise<T>): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error('Timed out.')), TIMEOUT_MS);
	});
	try {
		return await Promise.race([work, late]);
	} finally {
		clearTimeout(timer);
	}
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Whether the Device Key may be sent to this address: over https, or to this computer itself. */
function secureServer(server: string): boolean {
	try {
		const { protocol, hostname } = new URL(server);
		return protocol === 'https:' || (protocol === 'http:' && LOCAL_HOSTS.includes(hostname));
	} catch {
		return false;
	}
}

export class ApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.status = status;
	}
}

const header = (response: HttpResponse, wanted: string): string =>
	Object.entries(response.headers).find(([name]) => name.toLowerCase() === wanted)?.[1] ?? '';

export function createClient(http: Http, server: string, key = '') {
	async function call(path: string, init: { method?: HttpRequest['method']; body?: unknown; etag?: string } = {}): Promise<HttpResponse> {
		if (!secureServer(server)) throw new ApiError('The ReadMeliora address must start with https://.', 400);
		const headers: Record<string, string> = { accept: 'application/json' };
		if (key) headers.authorization = `Bearer ${key}`;
		if (init.etag) headers['if-none-match'] = init.etag;
		if (init.body !== undefined) headers['content-type'] = 'application/json';
		let response: HttpResponse;
		try {
			response = await withTimeout(
				http({
					url: server + path,
					method: init.method ?? 'GET',
					headers,
					body: init.body === undefined ? undefined : JSON.stringify(init.body)
				})
			);
		} catch {
			throw new ApiError(`Could not reach ${server}. Check your connection.`, 0);
		}
		if (response.status >= 400) {
			const message = record(response.json).message;
			throw new ApiError(
				typeof message === 'string' && message ? message : `ReadMeliora answered ${response.status}.`,
				response.status
			);
		}
		return response;
	}

	function serverPath(path: string): string {
		const safe = apiPath(path);
		if (!safe) throw new ApiError('That address is not on ReadMeliora.', 400);
		return safe;
	}

	return {
		async pair(code: string, name: string, model: Model): Promise<{ deviceKey: string; device: PairedDevice }> {
			const response = await call('/api/devices/pair', { method: 'POST', body: { code, name, model } });
			return parsePairing(response.json);
		},
		async unpair(): Promise<void> {
			await call('/api/devices/me', { method: 'DELETE' });
		},
		/** `allItems` also covers Items with no Highlights. */
		async highlights(cursor: string, allItems = false): Promise<SyncPage> {
			const query = [allItems ? 'items=all' : '', cursor ? `cursor=${encodeURIComponent(cursor)}` : ''].filter(Boolean);
			return parseSyncPage((await call(`/api/sync/highlights${query.length ? `?${query.join('&')}` : ''}`)).json);
		},
		/** One note as it is now, or null when ReadMeliora has nothing for this key. */
		async note(key: string, allItems = false): Promise<SyncedNote | null> {
			const response = await call(`/api/sync/highlights?note=${encodeURIComponent(key)}${allItems ? '&items=all' : ''}`);
			return parseSyncPage(response.json).notes.find((note) => note.key === key) ?? null;
		},
		async labels(): Promise<Label[]> {
			return parseLabels((await call('/api/labels')).json);
		},
		/** Null when the text still matches `etag`; that answer uses none of the daily allowance. */
		async itemText(path: string, etag = ''): Promise<{ text: ItemText; etag: string } | null> {
			const safe = serverPath(path);
			let response: HttpResponse;
			try {
				response = await call(safe, { etag });
			} catch (cause) {
				// A browser reports a refused If-None-Match header as a failed connection, so ask plainly.
				if (!etag || !(cause instanceof ApiError && cause.status === 0)) throw cause;
				response = await call(safe);
			}
			if (response.status === 304) return null;
			return { text: parseItemText(response.json), etag: header(response, 'etag') };
		},
		async download(path: string): Promise<{ bytes: ArrayBuffer; type: string }> {
			const response = await call(serverPath(path));
			return { bytes: response.arrayBuffer, type: header(response, 'content-type') };
		}
	};
}

export type Client = ReturnType<typeof createClient>;
