import { requestUrl, type RequestUrlResponse } from 'obsidian';

/** One Highlight as GET /api/sync/highlights sends it. */
export interface SyncedHighlight {
	id: string;
	kind: string;
	color: string;
	excerpt: string;
	note: string;
	tags: string[];
	page: number | null;
	/** Server path of a screenshot's image, or null for text. */
	image: string | null;
	/** Server path that opens the Highlight in ReadMeliora, or null when its Item is gone. */
	path: string | null;
	createdAt: string;
	updatedAt: string;
}

/** One Highlight Note: an Item (or a page) and every Highlight it holds now, in reading order. */
export interface SyncedNote {
	/** 'item:<id>', 'page:<url>' or 'title:<title>'. */
	key: string;
	kind: 'item' | 'page' | 'title';
	itemId: string | null;
	/** True when the Item was deleted in ReadMeliora; its Highlights live on. */
	removed: boolean;
	title: string;
	url: string | null;
	site: string | null;
	savedAt: string | null;
	status: string | null;
	read: boolean | null;
	labels: string[];
	path: string | null;
	highlights: SyncedHighlight[];
	deletedHighlightIds: string[];
}

export interface SyncPage {
	full: boolean;
	hasMore: boolean;
	cursor: string;
	notes: SyncedNote[];
}

export interface PairedDevice {
	id: string;
	name: string;
	model: string;
}

export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number
	) {
		super(message);
	}
}

function messageFrom(response: RequestUrlResponse): string {
	try {
		const message = response.json?.message;
		if (typeof message === 'string' && message) return message;
	} catch {
		// Not JSON.
	}
	return `ReadMeliora answered ${response.status}.`;
}

async function call(server: string, path: string, init: { method?: string; key?: string; body?: unknown } = {}) {
	let response: RequestUrlResponse;
	try {
		response = await requestUrl({
			url: server + path,
			method: init.method ?? 'GET',
			headers: {
				accept: 'application/json',
				...(init.key ? { authorization: `Bearer ${init.key}` } : {})
			},
			contentType: init.body === undefined ? undefined : 'application/json',
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
			throw: false
		});
	} catch {
		throw new ApiError(`Could not reach ${server}. Check your connection.`, 0);
	}
	if (response.status >= 400) throw new ApiError(messageFrom(response), response.status);
	return response;
}

export async function pair(server: string, code: string, name: string): Promise<{ deviceKey: string; device: PairedDevice }> {
	const response = await call(server, '/api/devices/pair', { method: 'POST', body: { code, name, model: 'obsidian' } });
	return response.json;
}

export async function unpair(server: string, key: string): Promise<void> {
	await call(server, '/api/devices/me', { method: 'DELETE', key });
}

export async function highlightChanges(server: string, key: string, cursor: string): Promise<SyncPage> {
	const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
	const response = await call(server, `/api/sync/highlights${query}`, { key });
	return response.json;
}

export async function download(server: string, key: string, path: string): Promise<{ bytes: ArrayBuffer; type: string }> {
	const response = await call(server, path, { key });
	const type = Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] || '';
	return { bytes: response.arrayBuffer, type };
}
