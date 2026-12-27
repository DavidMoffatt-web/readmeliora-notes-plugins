import { requestUrl } from 'obsidian';
import type { Http } from '../core/client.ts';

/** requestUrl works on desktop and mobile without CORS. */
export const obsidianHttp: Http = async (request) => {
	const response = await requestUrl({
		url: request.url,
		method: request.method,
		headers: request.headers,
		body: request.body,
		throw: false
	});
	return {
		status: response.status,
		// A getter that throws when the body is not JSON.
		get json(): unknown {
			try {
				return response.json as unknown;
			} catch {
				return undefined;
			}
		},
		get arrayBuffer() {
			return response.arrayBuffer;
		},
		headers: response.headers
	};
};
