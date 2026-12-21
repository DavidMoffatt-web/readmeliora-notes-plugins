// The user's templates, in Nunjucks (the Jinja2 syntax). A template that fails never stops a sync:
// the default is used instead and the problem is reported once.
import nunjucks from 'nunjucks';
import { fileNameFor } from './naming.ts';
import type { SyncedHighlight, SyncedNote } from './types.ts';

export interface Templates {
	/** Names a new note or page. */
	name: string;
	/** Text at the top of the Managed Section. */
	header: string;
	highlight: string;
}

export const DEFAULT_NAME_TEMPLATE = '{{ title }}';
export const DEFAULT_HEADER_TEMPLATE = '';

export const OBSIDIAN_HIGHLIGHT_TEMPLATE = `> [!rm-{{ color }}] {{ ('Page ' + page + ' · ') if page }}{{ ('[Open in ReadMeliora](' + url + ')') if url else 'Highlight' }}
{% if image %}
{{ ('![[' + image + ']]') | quote }}
{% elif text %}
{{ text | quote }}
{% elif isScreenshot %}
> (Screenshot not downloaded yet)
{% endif %}
{% if note %}

{{ note }}
{% endif %}
{% if tags.length %}

Tags: {{ tags | join(', ') }}
{% endif %}`;

// A line that ends in a `{% … %}` tag joins the next one (trimBlocks), so the link line uses
// `{{ … if … }}` instead.

/**
 * In Logseq the note is a child block of its own, so the template leaves it out. The empty line ends
 * the quote; without it Logseq reads the link and tags as part of it.
 */
export const LOGSEQ_HIGHLIGHT_TEMPLATE = `{% if text %}
{{ text | quote }}

{% elif isScreenshot %}
> (Screenshot: open it in ReadMeliora)

{% endif %}
{{ ('Page ' + page + ' · ') if page }}{{ ('[Open in ReadMeliora](' + url + ')') if url else 'Highlight' }}
{% if tags.length %}
Tags: {{ tags | join(', ') }}
{% endif %}`;

export function quoteLines(text: string): string {
	return text
		.split('\n')
		.map((line) => (line.trim() ? `> ${line}` : '>'))
		.join('\n');
}

const COLORS = new Set(['yellow', 'green', 'blue', 'pink']);

export function highlightColor(color: string): string {
	return COLORS.has(color) ? color : 'yellow';
}

// The default templates again in plain TypeScript, for where Nunjucks cannot run: it compiles with
// `new Function`, which a Content Security Policy can forbid. A test holds the two to the same output.
type Context = Record<string, unknown>;
const string = (value: unknown) => String(value ?? '');
const tagLine = (context: Context) => (Array.isArray(context.tags) && context.tags.length ? context.tags.join(', ') : '');
const linkLine = ({ page, url }: Context) =>
	`${page ? `Page ${string(page)} · ` : ''}${url ? `[Open in ReadMeliora](${string(url)})` : 'Highlight'}`;

function plainObsidian(context: Context): string {
	const { image, text, note, color, isScreenshot } = context;
	let out = `> [!rm-${string(color)}] ${linkLine(context)}\n`;
	if (image) out += `${quoteLines(`![[${string(image)}]]`)}\n`;
	else if (text) out += `${quoteLines(string(text))}\n`;
	else if (isScreenshot) out += '> (Screenshot not downloaded yet)\n';
	if (note) out += `\n${string(note)}\n`;
	const tags = tagLine(context);
	if (tags) out += `\nTags: ${tags}\n`;
	return out;
}

function plainLogseq(context: Context): string {
	const { text, isScreenshot } = context;
	let out = '';
	if (text) out += `${quoteLines(string(text))}\n\n`;
	else if (isScreenshot) out += '> (Screenshot: open it in ReadMeliora)\n\n';
	out += `${linkLine(context)}\n`;
	const tags = tagLine(context);
	if (tags) out += `Tags: ${tags}\n`;
	return out;
}

const environment = new nunjucks.Environment(null, { autoescape: false, trimBlocks: true, lstripBlocks: true });
environment.addFilter('quote', (value: unknown) => quoteLines(String(value ?? '')));
environment.addFilter('date', (value: unknown) => String(value ?? '').slice(0, 10));

/** Note-wide template variables. */
export function noteContext(note: SyncedNote, server: string): Record<string, unknown> {
	return {
		title: note.title,
		url: note.url ?? '',
		site: note.site ?? '',
		type: note.type ?? '',
		savedAt: note.savedAt ?? '',
		labels: note.labels,
		picture: note.picture ?? '',
		wordCount: note.wordCount ?? '',
		readmelioraUrl: note.path ? server + note.path : '',
		removed: note.removed,
		highlightCount: note.highlights.length
	};
}

export function highlightContext(
	highlight: SyncedHighlight,
	note: SyncedNote,
	server: string,
	image: string | null
): Record<string, unknown> {
	return {
		item: noteContext(note, server),
		text: highlight.excerpt.trim(),
		note: highlight.note.trim(),
		tags: highlight.tags,
		color: highlightColor(highlight.color),
		page: highlight.page ?? '',
		url: highlight.path ? server + highlight.path : '',
		createdAt: highlight.createdAt,
		updatedAt: highlight.updatedAt,
		image: image ?? '',
		isScreenshot: highlight.image !== null
	};
}

/** Renders the templates for one sync, remembering the first thing that went wrong. */
export class Renderer {
	private readonly templates: Templates;
	private readonly defaults: Templates;
	error: string | null = null;

	constructor(templates: Partial<Templates>, highlightDefault: string) {
		this.defaults = { name: DEFAULT_NAME_TEMPLATE, header: DEFAULT_HEADER_TEMPLATE, highlight: highlightDefault };
		this.templates = {
			name: templates.name?.trim() ? templates.name : this.defaults.name,
			header: templates.header?.trim() ? templates.header : this.defaults.header,
			highlight: templates.highlight?.trim() ? templates.highlight : this.defaults.highlight
		};
	}

	private render(which: keyof Templates, context: Context): string {
		if (this.templates[which] !== this.defaults[which]) {
			try {
				return environment.renderString(this.templates[which], context).trimEnd();
			} catch (cause) {
				this.error ??= `The ${which} template has a mistake, so the default was used. ${cause instanceof Error ? cause.message : ''}`.trim();
			}
		}
		try {
			return environment.renderString(this.defaults[which], context).trimEnd();
		} catch {
			return this.plain(which, context).trimEnd();
		}
	}

	private plain(which: keyof Templates, context: Context): string {
		if (which === 'name') return string(context.title);
		if (which === 'header') return '';
		return this.defaults.highlight === LOGSEQ_HIGHLIGHT_TEMPLATE ? plainLogseq(context) : plainObsidian(context);
	}

	/** The file or page name for a new note, safe to use as one. */
	name(note: SyncedNote, server: string): string {
		return fileNameFor(this.render('name', noteContext(note, server)));
	}

	header(note: SyncedNote, server: string): string {
		return this.render('header', noteContext(note, server)).trim();
	}

	highlight(highlight: SyncedHighlight, note: SyncedNote, server: string, image: string | null): string {
		return this.render('highlight', highlightContext(highlight, note, server, image));
	}
}
