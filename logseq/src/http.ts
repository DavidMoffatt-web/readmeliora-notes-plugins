import type { Http } from '../../core/client.ts';

/** The browser's fetch. ReadMeliora has to allow the plugin's origin (CORS) on the routes it uses. */
export const fetchHttp: Http = async (request) => {
	const response = await fetch(request.url, {
		method: request.method,
		headers: request.headers,
		body: request.body,
		cache: 'no-store'
	});
	const arrayBuffer = await response.arrayBuffer();
	let json: unknown;
	if (response.headers.get('content-type')?.includes('json')) {
		try {
			json = JSON.parse(new TextDecoder().decode(arrayBuffer));
		} catch {
			json = undefined;
		}
	}
	return { status: response.status, json, arrayBuffer, headers: Object.fromEntries(response.headers) };
};
