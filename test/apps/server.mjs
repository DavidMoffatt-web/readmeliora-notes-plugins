// Stands in for ReadMeliora: the routes the plugins use, over http on this computer.
import { createServer } from 'node:http';

const CORS = {
	'access-control-allow-origin': '*',
	'access-control-allow-headers': 'authorization, content-type, if-none-match',
	'access-control-allow-methods': 'GET, POST, DELETE',
	'access-control-expose-headers': 'etag'
};
const KEY = 'test-key';

export async function startServer(state) {
	const requests = [];

	function answer(request, body) {
		const url = new URL(request.url, 'http://localhost');
		if (url.pathname === '/api/devices/pair') {
			return { json: { deviceKey: KEY, device: { id: 'd', name: JSON.parse(body).name, model: 'x' } } };
		}
		if (request.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: {} };
		if (url.pathname === '/api/sync/highlights') {
			const all = url.searchParams.get('items') === 'all';
			const only = url.searchParams.get('note');
			const cursor = `${state.version}${all}`;
			const sent = !only && url.searchParams.get('cursor') === cursor;
			const notes = state.notes.filter((note) => !sent && (all || note.highlights.length) && (!only || note.key === only));
			return { json: { full: false, hasMore: false, cursor, notes } };
		}
		const id = /^\/api\/sync\/items\/([^/]+)\/text$/.exec(url.pathname)?.[1];
		const note = state.notes.find(({ itemId }) => itemId === id);
		if (!note) return { status: 404, json: {} };
		const etag = note.textVersion;
		if (request.headers['if-none-match'] === etag) return { status: 304 };
		return { etag, json: { id, title: note.title, url: note.url, markdown: state.texts[id], updatedAt: null, truncated: false } };
	}

	const server = createServer((request, response) => {
		if (request.method === 'OPTIONS') return response.writeHead(204, CORS).end();
		requests.push(`${request.method} ${request.url}`);
		let body = '';
		request.on('data', (part) => (body += part));
		request.on('end', () => {
			const { status = 200, json, etag } = answer(request, body);
			response.writeHead(status, { ...CORS, 'content-type': 'application/json', ...(etag ? { etag } : {}) });
			response.end(json && JSON.stringify(json));
		});
	});
	await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
	return { url: `http://127.0.0.1:${server.address().port}`, requests };
}
