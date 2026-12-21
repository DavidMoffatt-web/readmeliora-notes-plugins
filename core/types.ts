/** What kind of thing an Item is, as ReadMeliora sends it. */
export type NoteType = 'article' | 'pdf' | 'book' | 'video' | 'email' | 'other';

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
	/** Null when there is no Item, or the server is too old to say. */
	type: NoteType | null;
	/** Absolute address of the Item's picture. */
	picture: string | null;
	wordCount: number | null;
	/** Server path of the Item's full text. */
	textPath: string | null;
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

export interface Label {
	id: string;
	name: string;
}

export interface ItemText {
	id: string;
	title: string;
	url: string | null;
	markdown: string;
	updatedAt: string | null;
}

/** An Item whose full text is still to be fetched. */
export interface PendingText {
	key: string;
	path: string;
}

/** What happens to a Highlight in the notes app after it is deleted in ReadMeliora. */
export type DeletedHighlights = 'remove' | 'keep';
