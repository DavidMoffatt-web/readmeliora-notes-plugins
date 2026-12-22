// What a finished sync says, and its line in the daily note or journal.
import type { SyncResult } from './sync.ts';

/** Links in one daily note or journal line. */
export const DAILY_LINKS = 20;

export const NOTHING_ON = 'turn on Highlights, Full text of highlighted articles or Sync all items in the settings first.';

export function summary({ off, created, updated, waiting }: SyncResult): string {
	if (off) return NOTHING_ON;
	const parts = [];
	if (created) parts.push(`${created} new ${created === 1 ? 'note' : 'notes'}`);
	if (updated) parts.push(`${updated} updated`);
	const done = parts.length ? `${parts.join(', ')}.` : 'up to date.';
	return waiting ? `${done} ${waiting} ${waiting === 1 ? 'text is' : 'texts are'} still to come.` : done;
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
	const all = [...new Set(links)];
	const notes = all.slice(0, DAILY_LINKS).map((link) => `[[${link}]]`).join(', ');
	const more = all.length > DAILY_LINKS ? ` and ${all.length - DAILY_LINKS} more` : '';
	return `Synced ${what} from ReadMeliora: ${notes}${more}`;
}
