// Today's journal page name, for the rare case Logseq has not made it yet.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function ordinal(n: number): string {
	const teen = n % 100 >= 11 && n % 100 <= 13;
	const suffix = teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
	return `${n}${suffix}`;
}

/** 20261221, as Logseq's :block/journal-day holds it. */
export function journalDay(date: Date): number {
	return date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate();
}

/** A date in Logseq's preferred date format (date-fns tokens, e.g. "MMM do, yyyy"). */
export function formatJournalDate(date: Date, format: string): string {
	const day = date.getDate();
	const month = date.getMonth();
	const weekday = date.getDay();
	const pad = (n: number) => String(n).padStart(2, '0');
	const tokens: Record<string, string> = {
		yyyy: String(date.getFullYear()),
		MMMM: MONTHS[month],
		MMM: MONTHS[month].slice(0, 3),
		MM: pad(month + 1),
		M: String(month + 1),
		do: ordinal(day),
		dd: pad(day),
		d: String(day),
		EEEE: DAYS[weekday],
		EEE: DAYS[weekday].slice(0, 3),
		EE: DAYS[weekday].slice(0, 3),
		E: DAYS[weekday].slice(0, 3)
	};
	return format.replace(/yyyy|MMMM|MMM|MM|M|do|dd|d|EEEE|EEE|EE|E/g, (token) => tokens[token]);
}
