// The ReadMeliora API, over whatever HTTP function the notes app offers.
import { apiPath, parseItemText, parseLabels, parsePairing, parseSyncPage, record } from './parse.ts';
import type { ItemText, Label, PairedDevice, SyncPage } from './types.ts';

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

export class ApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.status = status;
	}
}

export function createClient(http: Http, server: string, key = '') {
	async function call(path: string, init: { method?: HttpRequest['method']; body?: unknown } = {}): Promise<HttpResponse> {
		const headers: Record<string, string> = { accept: 'application/json' };
		if (key) headers.authorization = `Bearer ${key}`;
		if (init.body !== undefined) headers['content-type'] = 'application/json';
		let response: HttpResponse;
		try {
			response = await http({
				url: server + path,
				method: init.method ?? 'GET',
				headers,
				body: init.body === undefined ? undefined : JSON.stringify(init.body)
			});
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
		if (!safe) throw new ApiError('That address is not on ReadMeliora.', 0);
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
		async highlights(cursor: string): Promise<SyncPage> {
			const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
			return parseSyncPage((await call(`/api/sync/highlights${query}`)).json);
		},
		async labels(): Promise<Label[]> {
			return parseLabels((await call('/api/labels')).json);
		},
		async itemText(path: string): Promise<ItemText> {
			return parseItemText((await call(serverPath(path))).json);
		},
		async download(path: string): Promise<{ bytes: ArrayBuffer; type: string }> {
			const response = await call(serverPath(path));
			const type = Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? '';
			return { bytes: response.arrayBuffer, type };
		}
	};
}

export type Client = ReturnType<typeof createClient>;
