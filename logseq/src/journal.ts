import '@logseq/libs';
import { formatJournalDate, journalDay } from '../../core/journal.ts';
import { record } from '../../core/parse.ts';

async function todayPage(): Promise<string | null> {
	const today = new Date();
	const rows = await logseq.DB.datascriptQuery<unknown>(
		`[:find (pull ?p [:block/name :block/original-name]) :where [?p :block/journal-day ${journalDay(today)}]]`
	);
	const page = record(Array.isArray(rows) && Array.isArray(rows[0]) ? rows[0][0] : null);
	const found = page['original-name'] ?? page.originalName ?? page.name;
	if (typeof found === 'string') return found;
	const { preferredDateFormat } = await logseq.App.getUserConfigs();
	const name = formatJournalDate(today, preferredDateFormat);
	await logseq.Editor.createPage(name, {}, { journal: true, redirect: false, createFirstBlock: false });
	return name;
}

export async function appendToJournal(line: string): Promise<void> {
	const page = await todayPage();
	if (page) await logseq.Editor.appendBlockInPage(page, line);
}
