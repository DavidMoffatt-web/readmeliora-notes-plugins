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
import { FULL_TEXT_LINK, HIGHLIGHTS_LINK, placeholder } from '../../core/library.ts';
import { DELETED_NOTICE, DELETED_STATUS, ID_PROPERTY, TEXT_ID_PROPERTY, fullText, ownStatus } from '../../core/markdown.ts';
import { HIGHLIGHTS_FOLDER, LIBRARY_FOLDER, placeName } from '../../core/naming.ts';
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
		if (Array.isArray(result)) rows.push(...result);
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

function pageEditor(page: string): PageEditor {
	const added = (block: BlockEntity | null) => {
		if (!block) throw new Error(`Logseq did not add a block to "${page}".`);
		return block.uuid;
	};
	return {
		append: async (content) => added(await logseq.Editor.appendBlockInPage(page, content)),
		insert: async (uuid, content, at) => added(await logseq.Editor.insertBlock(uuid, content, { ...at, focus: false })),
		update: (uuid, content) => logseq.Editor.updateBlock(uuid, content),
		remove: (uuid) => logseq.Editor.removeBlock(uuid)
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
		this.check();
		if ((await currentGraph()) !== this.graph) throw new StopSync('The graph was changed during the sync.');
	}

	keysFor(id: string): string[] {
		return keysForId(id);
	}

	exists(key: string): boolean {
		return this.pages.has(idValue(key));
	}

	/** Where a new page goes: a free name, or the page already there with this id. */
	private async place(folder: string, name: string, property: string, key: string): Promise<{ name: string; adopt: boolean }> {
		const placed = await placeName(name, async (candidate) => {
			const page = `${folder}/${candidate}`;
			const known = this.ids.get(page.toLowerCase());
			if (known !== undefined && known !== `${property} ${idValue(key)}`) return 'taken';
			if ((await logseq.Editor.getPage(page)) === null) return 'free';
			return ownsPage(await pageBlocks(page), property, key) ? 'same' : 'taken';
		});
		return { name: `${folder}/${placed.name}`, adopt: placed.adopt };
	}

	/** Makes the page and its properties block, which creating it with properties does not promise. */
	private async createPage(name: string, property: string, properties: Map<string, string>): Promise<void> {
		const page = await logseq.Editor.createPage(name, Object.fromEntries(properties), { redirect: false, createFirstBlock: false });
		if (!page) throw new Error(`Logseq did not make the page "${name}".`);
		await this.writeProperties(name, property, await pageBlocks(name), properties);
		this.ids.set(name.toLowerCase(), `${property} ${properties.get(property)}`);
	}

	async write(note: SyncedNote): Promise<WriteOutcome> {
		await this.checkGraph();
		const { server } = this.settings;
		const id = idValue(note.key);
		const properties = pageProperties(note, server);
		let name = this.pages.get(id)?.name;
		let created = false;
		if (!name) {
			const folder = `${this.settings.folder}/${HIGHLIGHTS_FOLDER}`;
			const placed = await this.place(folder, this.renderer.name(note, server), ID_PROPERTY, note.key);
			name = placed.name;
			if (!placed.adopt) {
				await this.createPage(name, ID_PROPERTY, properties);
				created = true;
			}
			this.pages.set(id, { name });
		}
		let changed = false;
		let blocks = await pageBlocks(name);
		if (!created) {
			changed = await this.writeProperties(name, ID_PROPERTY, blocks, properties);
			if (changed) blocks = await pageBlocks(name);
		}

		const operations = planPage(blocks, desiredPage(note, server, this.renderer), this.settings.deletedHighlights);
		await this.checkGraph();
		await applyPlan(operations, pageEditor(name));
		await this.link(id);
		return {
			status: created ? 'created' : changed || operations.length ? 'updated' : 'unchanged',
			link: name,
			highlights: changedCount(operations)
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
			await logseq.Editor.updateBlock(block.uuid, content);
		} else if (blocks.length) {
			await logseq.Editor.insertBlock(blocks[0].uuid, joinBlock('', properties), { sibling: true, before: true, focus: false });
		} else {
			await logseq.Editor.appendBlockInPage(page, joinBlock('', properties));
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
		await logseq.Editor.updateBlock(block.uuid, mergeBlock(block.content, body, new Map([[name, `[[${target}]]`]]), []));
		return true;
	}

	/** Links an article's Highlight Page and Library Page to each other, once it has both. */
	private async link(id: string): Promise<boolean> {
		const note = this.pages.get(id);
		const library = this.texts.get(id);
		if (!note || !library) return false;
		await this.checkGraph();
		const one = await this.setLink(note.name, ID_PROPERTY, FULL_TEXT_LINK, library.name);
		const two = await this.setLink(library.name, TEXT_ID_PROPERTY, HIGHLIGHTS_LINK, note.name);
		return one || two;
	}

	hasLibrary(key: string): boolean {
		return this.texts.has(idValue(key));
	}

	/** Changes the blocks that stand for the text, or hold it. */
	private async applyText(page: string, plan: FullTextPlan, children: string[] = []): Promise<boolean> {
		await this.checkGraph();
		for (const uuid of plan.remove) await logseq.Editor.removeBlock(uuid);
		for (const { uuid, content } of plan.release) await logseq.Editor.updateBlock(uuid, content);
		if (plan.add) {
			const parent = await logseq.Editor.appendBlockInPage(page, plan.add);
			if (!parent) throw new Error(`Logseq did not add a block to "${page}".`);
			if (children.length) {
				await logseq.Editor.insertBatchBlock(parent.uuid, children.map((content) => ({ content })), { sibling: false });
			}
		}
		return !!(plan.remove.length || plan.release.length || plan.add);
	}

	async writeLibrary(note: SyncedNote): Promise<WriteOutcome> {
		await this.checkGraph();
		const { server } = this.settings;
		const id = idValue(note.key);
		const properties = libraryProperties(note, server);
		let name = this.texts.get(id)?.name;
		let created = false;
		if (!name) {
			const folder = `${this.settings.folder}/${LIBRARY_FOLDER}`;
			const placed = await this.place(folder, this.renderer.name(note, server), TEXT_ID_PROPERTY, note.key);
			name = placed.name;
			if (!placed.adopt) {
				await this.createPage(name, TEXT_ID_PROPERTY, properties);
				created = true;
			}
			this.texts.set(id, { name });
		}
		let changed = false;
		if (!created) changed = await this.writeProperties(name, TEXT_ID_PROPERTY, await pageBlocks(name), properties, LIBRARY_PROPERTIES);
		const blocks = await pageBlocks(name);
		if (!hasFullText(blocks)) changed = (await this.applyText(name, planPlaceholder(blocks, placeholder(note, server).body))) || changed;
		changed = (await this.link(id)) || changed;
		return { status: created ? 'created' : changed ? 'updated' : 'unchanged', link: name, highlights: 0 };
	}

	async hasText(key: string): Promise<boolean> {
		const page = this.texts.get(idValue(key));
		return !!page && hasFullText(await pageBlocks(page.name));
	}

	async writeText(key: string, text: ItemText): Promise<void> {
		await this.checkGraph();
		const name = this.texts.get(idValue(key))?.name;
		if (!name) return;
		const paragraphs = textBlocks(fullText(text, this.settings.server));
		await this.applyText(name, planFullText(await pageBlocks(name), paragraphs), paragraphs);
		// Once the text is there, so a page is never left with neither.
		if (paragraphs.length) await this.applyText(name, planPlaceholder(await pageBlocks(name), null));
	}

	async removeLibrary(key: string): Promise<'updated' | 'unchanged'> {
		await this.checkGraph();
		const id = idValue(key);
		const name = this.texts.get(id)?.name;
		if (!name) return 'unchanged';
		let blocks = await pageBlocks(name);
		if (!ownsPage(blocks, TEXT_ID_PROPERTY, key)) return 'unchanged';
		const remove = this.settings.deletedHighlights === 'remove';
		if (remove && pageIsUntouched(blocks)) {
			const note = this.pages.get(id);
			const block = note ? propertiesBlock(await pageBlocks(note.name), ID_PROPERTY) : null;
			if (block && splitBlock(block.content).properties.get(FULL_TEXT_LINK) === `[[${name}]]`) {
				await logseq.Editor.updateBlock(block.uuid, mergeBlock(block.content, splitBlock(block.content).body, new Map(), [FULL_TEXT_LINK]));
			}
			await this.checkGraph();
			await logseq.Editor.deletePage(name);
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
				await this.checkGraph();
				await logseq.Editor.updateBlock(block.uuid, content);
				changed = true;
			}
		}
		if (remove) this.texts.delete(id);
		return changed ? 'updated' : 'unchanged';
	}
}
