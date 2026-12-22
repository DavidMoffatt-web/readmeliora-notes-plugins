import type { SyncedHighlight, SyncedNote } from '../core/types.ts';

export const SERVER = 'https://readmeliora.com';

export function highlight(changes: Partial<SyncedHighlight> = {}): SyncedHighlight {
	return {
		id: 'h1',
		kind: 'text',
		color: 'yellow',
		excerpt: 'A kettle takes its time.',
		note: '',
		tags: [],
		page: null,
		image: null,
		path: '/app/library/abc?highlight=h1',
		createdAt: '2026-10-01T10:00:00.000Z',
		updatedAt: '2026-10-01T10:00:00.000Z',
		...changes
	};
}

export function note(changes: Partial<SyncedNote> = {}): SyncedNote {
	return {
		key: 'item:abc',
		kind: 'item',
		itemId: 'abc',
		removed: false,
		title: 'On slow mornings',
		url: 'https://example.com/slow',
		site: 'example.com',
		savedAt: '2026-10-01T09:00:00.000Z',
		status: 'library',
		read: false,
		labels: ['Essays'],
		path: '/app/library/abc',
		type: null,
		picture: null,
		wordCount: null,
		textPath: null,
		textVersion: null,
		highlights: [highlight()],
		deletedHighlightIds: [],
		...changes
	};
}
