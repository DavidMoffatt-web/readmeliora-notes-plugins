// What a finished sync says, and its line in the daily note or journal.
import type { SyncResult } from './sync.ts';

export function summary({ created, updated }: SyncResult): string {
	if (!created && !updated) return 'up to date.';
	const parts = [];
	if (created) parts.push(`${created} new ${created === 1 ? 'note' : 'notes'}`);
	if (updated) parts.push(`${updated} updated`);
	return `${parts.join(', ')}.`;
}

/** Null when every note was written. */
export function failureLine({ failed, failure }: SyncResult): string | null {
	if (!failed) return null;
	return `${failed} ${failed === 1 ? 'note' : 'notes'} could not be written and will be tried again. ${failure}`.trim();
}

/** Null when the sync changed nothing. */
export function dailyLine({ highlights, links }: SyncResult): string | null {
	if (!links.length) return null;
	const what = highlights ? `${highlights} ${highlights === 1 ? 'highlight' : 'highlights'}` : 'changes';
	const notes = [...new Set(links)].map((link) => `[[${link}]]`).join(', ');
	return `Synced ${what} from ReadMeliora: ${notes}`;
}
