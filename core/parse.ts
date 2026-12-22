// Turns what the server sent (unknown JSON) into the types in types.ts.
import type { ItemText, Label, NoteType, PairedDevice, SyncPage, SyncedHighlight, SyncedNote } from './types.ts';

const NOTE_TYPES: readonly NoteType[] = ['article', 'pdf', 'book', 'video', 'email', 'other'];

export function record(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const numberOrNull = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const strings = (value: unknown): string[] => list(value).filter((v): v is string => typeof v === 'string');

/** A path on the ReadMeliora server, never a full address: the Device Key only goes to that server. */
export function apiPath(value: unknown): string | null {
	return typeof value === 'string' && value.startsWith('/api/') ? value : null;
}

function highlight(value: unknown): SyncedHighlight | null {
	const h = record(value);
	const id = text(h.id);
	if (!/^[\w-]+$/.test(id)) return null;
	return {
		id,
		kind: text(h.kind, 'text'),
		color: text(h.color, 'yellow'),
		excerpt: text(h.excerpt),
		note: text(h.note),
		tags: strings(h.tags),
		page: numberOrNull(h.page),
		image: apiPath(h.image),
		path: textOrNull(h.path),
		createdAt: text(h.createdAt),
		updatedAt: text(h.updatedAt)
	};
}

function note(value: unknown): SyncedNote | null {
	const n = record(value);
	const key = text(n.key);
	if (!key) return null;
	const picture = textOrNull(n.picture);
	return {
		key,
		kind: n.kind === 'page' || n.kind === 'title' ? n.kind : 'item',
		itemId: textOrNull(n.itemId),
		removed: n.removed === true,
		title: text(n.title) || 'Untitled',
		url: textOrNull(n.url),
		site: textOrNull(n.site),
		savedAt: textOrNull(n.savedAt),
		status: textOrNull(n.status),
		read: typeof n.read === 'boolean' ? n.read : null,
		labels: strings(n.labels),
		path: textOrNull(n.path),
		type: NOTE_TYPES.find((type) => type === n.type) ?? null,
		picture: picture && /^https?:\/\//i.test(picture) ? picture : null,
		wordCount: numberOrNull(n.wordCount),
		textPath: apiPath(n.textPath),
		textVersion: textOrNull(n.textVersion),
		highlights: list(n.highlights)
			.map(highlight)
			.filter((h) => h !== null),
		deletedHighlightIds: strings(n.deletedHighlightIds)
	};
}

export function parseSyncPage(value: unknown): SyncPage {
	const page = record(value);
	if (!Array.isArray(page.notes) || typeof page.cursor !== 'string') {
		throw new Error('ReadMeliora sent an answer the plugin does not understand.');
	}
	return {
		full: page.full === true,
		hasMore: page.hasMore === true,
		cursor: page.cursor,
		notes: page.notes.map(note).filter((n) => n !== null)
	};
}

export function parsePairing(value: unknown): { deviceKey: string; device: PairedDevice } {
	const body = record(value);
	const device = record(body.device);
	if (typeof body.deviceKey !== 'string' || !body.deviceKey) throw new Error('ReadMeliora did not send a device key.');
	return {
		deviceKey: body.deviceKey,
		device: { id: text(device.id), name: text(device.name), model: text(device.model) }
	};
}

export function parseLabels(value: unknown): Label[] {
	return list(value)
		.map((entry) => ({ id: text(record(entry).id), name: text(record(entry).name) }))
		.filter((label) => label.name);
}

export function parseItemText(value: unknown): ItemText {
	const body = record(value);
	if (typeof body.markdown !== 'string') throw new Error('ReadMeliora did not send the text.');
	return {
		id: text(body.id),
		title: text(body.title),
		url: textOrNull(body.url),
		markdown: body.markdown,
		updatedAt: textOrNull(body.updatedAt),
		truncated: body.truncated === true
	};
}
