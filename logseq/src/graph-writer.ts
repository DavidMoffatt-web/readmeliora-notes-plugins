// Writes Highlight Pages into the open graph, with the documented Editor and DB APIs.
import '@logseq/libs';
import type { BlockEntity } from '@logseq/libs/dist/LSPlugin';
import {
	LIBRARY_PROPERTIES,
	PAGE_PROPERTIES,
	PLACEHOLDER_PROPERTY,
	applyPlan,
	changedCount,
	desiredPage,
	hasFullText,
	idValue,
	isBlankPage,
	joinBlock,
	keysForId,
	libraryProperties,
	mergeBlock,
	ownsPage,
	pageIndex,
	pageIsUntouched,
	pageProperties,
	planFullText,
	planPage,
	planPlaceholder,
	propertiesBlock,
	propertyQueries,
	splitBlock,
	textBlocks,
	updatedProperties,
	type Block,
	type FullTextPlan,
	type PageEditor,
	type PageRef
} from '../../core/logseq.ts';
import { placeholder, textOrLink } from '../../core/library.ts';
import { DELETED_NOTICE, DELETED_STATUS, ID_PROPERTY, TEXT_ID_PROPERTY, ownStatus } from '../../core/markdown.ts';
import { HIGHLIGHTS_FOLDER, LIBRARY_FOLDER, placeName } from '../../core/naming.ts';
import { FULL_TEXT_LINK, HIGHLIGHTS_LINK } from '../../core/properties.ts';
import { StopSync, type NoteWriter, type WriteOutcome } from '../../core/sync.ts';
import { LOGSEQ_HIGHLIGHT_TEMPLATE, Renderer } from '../../core/templates.ts';
import type { ItemText, SyncedNote } from '../../core/types.ts';
import type { Settings } from './settings.ts';

export async function currentGraph(): Promise<string | null> {
	return (await logseq.App.getCurrentGraph())?.url ?? null;
}

export async function findPages(property: string): Promise<Map<string, PageRef>> {
	const rows: unknown[] = [];
	for (const query of propertyQueries(property)) {
		const result = await logseq.DB.datascriptQuery<unknown>(query);
		if (Array.isArray(result)) rows.push(...(result as unknown[]));
	}
	return pageIndex(rows, property);
}

function toBlock(entity: BlockEntity): Block {
	const children = (entity.children ?? []).filter((child): child is BlockEntity => !Array.isArray(child));
	return { uuid: entity.uuid, content: entity.content ?? '', children: children.map(toBlock) };
}

export async function pageBlocks(name: string): Promise<Block[]> {
	return ((await logseq.Editor.getPageBlocksTree(name)) ?? []).map(toBlock);
}

/** Every change to the graph goes through here, each checked first: `check` throws to stop it. */
function guardedEditor(check: () => Promise<void>) {
	const added = (block: BlockEntity | null, page: string) => {
		if (!block) throw new Error(`Logseq did not add a block to ${page}.`);
		return block.uuid;
	};
	return {
		async createPage(name: string, properties: Map<string, string>): Promise<void> {
			await check();
			const options = { redirect: false, createFirstBlock: false };
			const page = await logseq.Editor.createPage(name, Object.fromEntries(properties), options);
			if (!page) throw new Error(`Logseq did not make the page "${name}".`);
		},
		async deletePage(name: string): Promise<void> {
			await check();
			await logseq.Editor.deletePage(name);
		},
		async append(page: string, content: string): Promise<string> {
			await check();
			return added(await logseq.Editor.appendBlockInPage(page, content), `"${page}"`);
		},
		async insert(uuid: string, content: string, at: { sibling: boolean; before: boolean }): Promise<string> {
			await check();
			// Logseq takes `focus`, though its types leave it out.
			const options = { ...at, focus: false };
			return added(await logseq.Editor.insertBlock(uuid, content, options), 'a page');
		},
		async insertUnder(uuid: string, contents: string[]): Promise<void> {
			await check();
			await logseq.Editor.insertBatchBlock(uuid, contents.map((content) => ({ content })), { sibling: false });
		},
		async update(uuid: string, content: string): Promise<void> {
			await check();
			await logseq.Editor.updateBlock(uuid, content);
		},
		async remove(uuid: string): Promise<void> {
			await check();
			await logseq.Editor.removeBlock(uuid);
		}
	};
}

export class GraphWriter implements NoteWriter {
	private readonly settings: Settings;
	private readonly graph: string;
	/** Throws when nothing more may be written. */
	private readonly check: () => void;
	private readonly pages: Map<string, PageRef>;
	/** Library Pages. */
	private readonly texts: Map<string, PageRef>;
	/** The id of every page found or made, by lower-case name, so a taken name is known without reading the page. */
	private readonly ids = new Map<string, string>();
	readonly renderer: Renderer;
	private readonly editor = guardedEditor(() => this.checkGraph());

	private constructor(
		settings: Settings,
		graph: string,
		pages: Map<string, PageRef>,
		texts: Map<string, PageRef>,
		check: () => void
	) {
		this.check = check;
		this.settings = settings;
		this.graph = graph;
		this.pages = pages;
		this.texts = texts;
		for (const [property, found] of [[ID_PROPERTY, pages], [TEXT_ID_PROPERTY, texts]] as const) {
			for (const [id, { name }] of found) this.ids.set(name.toLowerCase(), `${property} ${id}`);
		}
		this.renderer = new Renderer(settings.templates, LOGSEQ_HIGHLIGHT_TEMPLATE);
	}

	/** Finds the graph's pages by their ReadMeliora id, whatever they are called now. */
	static async open(settings: Settings, graph: string, check: () => void): Promise<GraphWriter> {
		return new GraphWriter(settings, graph, await findPages(ID_PROPERTY), await findPages(TEXT_ID_PROPERTY), check);
	}

	/** The user may switch graphs, unpair or pair again mid-sync; writing must stop then. */
	private async checkGraph(): Promise<void> {
		const graph = await currentGraph();
		// After the wait, so it is the pairing there is now.
		this.check();
		if (graph !== this.graph) throw new StopSync('The graph was changed during the sync.');
	}

	keysFor(id: string): string[] {
		return keysForId(id);
	}

	exists(key: string): boolean {
		return this.pages.has(idValue(key));
	}

	/**
	 * The page with this id, else the one placed for it: adopted, or made. A blank page already there is
	 * taken over and counts as made.
	 */
	private async pageFor(
		known: Map<string, PageRef>,
		property: string,
		folder: string,
		note: SyncedNote,
		properties: Map<string, string>
	): Promise<{ name: string; created: boolean }> {
		const id = idValue(note.key);
		const found = known.get(id)?.name;
		if (found) return { name: found, created: false };
		const path = `${this.settings.folder}/${folder}`;
		let blank = false;
		const placed = await placeName(this.renderer.name(note, this.settings.server), async (candidate) => {
			const page = `${path}/${candidate}`;
			const owner = this.ids.get(page.toLowerCase());
			if (owner !== undefined && owner !== `${property} ${id}`) return 'taken';
			if ((await logseq.Editor.getPage(page)) === null) return 'free';
			const blocks = await pageBlocks(page);
			if (ownsPage(blocks, property, note.key)) return 'same';
			blank = isBlankPage(blocks);
			return blank ? 'free' : 'taken';
		});
		const name = `${path}/${placed.name}`;
		if (!placed.adopt) {
			if (!blank) await this.editor.createPage(name, properties);
			// Creating a page with properties does not promise its properties block.
			await this.writeProperties(name, property, await pageBlocks(name), properties);
		}
		this.ids.set(name.toLowerCase(), `${property} ${id}`);
		known.set(id, { name });
		return { name, created: !placed.adopt };
	}

	async write(note: SyncedNote): Promise<WriteOutcome> {
		const { server } = this.settings;
		const id = idValue(note.key);
		const properties = pageProperties(note, server);
		const { name, created } = await this.pageFor(this.pages, ID_PROPERTY, HIGHLIGHTS_FOLDER, note, properties);
		let changed = false;
		let blocks = await pageBlocks(name);
		if (!created) {
			changed = await this.writeProperties(name, ID_PROPERTY, blocks, properties);
			if (changed) blocks = await pageBlocks(name);
		}

		const operations = planPage(blocks, desiredPage(note, server, this.renderer), this.settings.deletedHighlights);
		await applyPlan(operations, this.editorFor(name));
		await this.link(id);
		const status = created ? 'created' : changed || operations.length ? 'updated' : 'unchanged';
		// With nothing written nothing was checked, and what was read may be another graph's.
		if (status === 'unchanged') await this.checkGraph();
		return { status, link: name, highlights: changedCount(operations) };
	}

	private editorFor(page: string): PageEditor {
		const editor = this.editor;
		return {
			append: (content) => editor.append(page, content),
			insert: (uuid, content, at) => editor.insert(uuid, content, at),
			update: (uuid, content) => editor.update(uuid, content),
			remove: (uuid) => editor.remove(uuid)
		};
	}

	private async writeProperties(
		page: string,
		property: string,
		blocks: Block[],
		properties: Map<string, string>,
		managed = PAGE_PROPERTIES
	): Promise<boolean> {
		const block = propertiesBlock(blocks, property);
		if (block) {
			const content = updatedProperties(block.content, properties, managed);
			if (content === null) return false;
			await this.editor.update(block.uuid, content);
		} else if (blocks.length) {
			await this.editor.insert(blocks[0].uuid, joinBlock('', properties), { sibling: true, before: true });
		} else {
			await this.editor.append(page, joinBlock('', properties));
		}
		return true;
	}

	/** Sets one property on a page's properties block, leaving a value that is not a link. */
	private async setLink(page: string, property: string, name: string, target: string): Promise<boolean> {
		const block = propertiesBlock(await pageBlocks(page), property);
		if (!block) return false;
		const { body, properties } = splitBlock(block.content);
		const current = properties.get(name);
		if (current === `[[${target}]]` || (current && !current.startsWith('[['))) return false;
		await this.editor.update(block.uuid, mergeBlock(block.content, body, new Map([[name, `[[${target}]]`]]), []));
		return true;
	}

	/** Links an article's Highlight Page and Library Page to each other, once it has both. */
	private async link(id: string): Promise<boolean> {
		const note = this.pages.get(id);
		const library = this.texts.get(id);
		if (!note || !library) return false;
		const one = await this.setLink(note.name, ID_PROPERTY, FULL_TEXT_LINK, library.name);
		const two = await this.setLink(library.name, TEXT_ID_PROPERTY, HIGHLIGHTS_LINK, note.name);
		return one || two;
	}

	hasLibrary(key: string): boolean {
		return this.texts.has(idValue(key));
	}

	/** Changes the blocks that stand for the text, or hold it. */
	private async applyText(page: string, plan: FullTextPlan, children: string[] = []): Promise<boolean> {
		for (const uuid of plan.remove) await this.editor.remove(uuid);
		for (const { uuid, content } of plan.release) await this.editor.update(uuid, content);
		if (plan.add) {
			const parent = await this.editor.append(page, plan.add);
			if (children.length) await this.editor.insertUnder(parent, children);
		}
		return !!(plan.remove.length || plan.release.length || plan.add);
	}

	async writeLibrary(note: SyncedNote): Promise<WriteOutcome> {
		const { server } = this.settings;
		const id = idValue(note.key);
		const properties = libraryProperties(note, server);
		const { name, created } = await this.pageFor(this.texts, TEXT_ID_PROPERTY, LIBRARY_FOLDER, note, properties);
		let changed = false;
		if (!created) changed = await this.writeProperties(name, TEXT_ID_PROPERTY, await pageBlocks(name), properties, LIBRARY_PROPERTIES);
		const blocks = await pageBlocks(name);
		if (!hasFullText(blocks)) changed = (await this.applyText(name, planPlaceholder(blocks, placeholder(note, server).body))) || changed;
		changed = (await this.link(id)) || changed;
		if (!created && !changed) await this.checkGraph();
		return { status: created ? 'created' : changed ? 'updated' : 'unchanged', link: name, highlights: 0 };
	}

	async hasText(key: string): Promise<boolean> {
		const page = this.texts.get(idValue(key));
		return !!page && hasFullText(await pageBlocks(page.name));
	}

	async writeText(key: string, text: ItemText): Promise<void> {
		const name = this.texts.get(idValue(key))?.name;
		if (!name) return;
		const paragraphs = textBlocks(textOrLink(text, key, this.settings.server));
		const wrote = await this.applyText(name, planFullText(await pageBlocks(name), paragraphs), paragraphs);
		const blocks = await pageBlocks(name);
		// Logseq may add nothing and not say so.
		if (planFullText(blocks, paragraphs).add) throw new Error(`Logseq did not add the text to "${name}".`);
		// Once the text is there, so a page is never left with neither.
		const cleared = await this.applyText(name, planPlaceholder(blocks, null));
		if (!wrote && !cleared) await this.checkGraph();
	}

	async removeLibrary(key: string): Promise<'updated' | 'unchanged'> {
		const id = idValue(key);
		const name = this.texts.get(id)?.name;
		if (!name) return 'unchanged';
		let blocks = await pageBlocks(name);
		if (!ownsPage(blocks, TEXT_ID_PROPERTY, key)) {
			// Another graph would not have the page either, and the deletion must not count as done there.
			await this.checkGraph();
			return 'unchanged';
		}
		const remove = this.settings.deletedHighlights === 'remove';
		if (remove && pageIsUntouched(blocks)) {
			const note = this.pages.get(id);
			const block = note ? propertiesBlock(await pageBlocks(note.name), ID_PROPERTY) : null;
			if (block && splitBlock(block.content).properties.get(FULL_TEXT_LINK) === `[[${name}]]`) {
				await this.editor.update(block.uuid, mergeBlock(block.content, splitBlock(block.content).body, new Map(), [FULL_TEXT_LINK]));
			}
			await this.editor.deletePage(name);
			this.texts.delete(id);
			this.ids.delete(name.toLowerCase());
			return 'updated';
		}
		let changed = false;
		if (!hasFullText(blocks) && blocks.some((block) => splitBlock(block.content).properties.has(PLACEHOLDER_PROPERTY))) {
			changed = await this.applyText(name, planPlaceholder(blocks, DELETED_NOTICE));
			blocks = await pageBlocks(name);
		}
		const block = propertiesBlock(blocks, TEXT_ID_PROPERTY);
		if (block) {
			const { body, properties } = splitBlock(block.content);
			if (ownStatus(properties.get('status'))) properties.set('status', DELETED_STATUS);
			// Kept because they wrote on it: without its id no sync touches it again.
			if (remove) properties.delete(TEXT_ID_PROPERTY);
			const content = joinBlock(body, properties);
			if (content !== block.content) {
				await this.editor.update(block.uuid, content);
				changed = true;
			}
		}
		if (!changed) await this.checkGraph();
		if (remove) this.texts.delete(id);
		return changed ? 'updated' : 'unchanged';
	}
}
