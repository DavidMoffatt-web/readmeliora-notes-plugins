// Writes Highlight Pages into the open graph, with the documented Editor and DB APIs.
import '@logseq/libs';
import type { BlockEntity } from '@logseq/libs/dist/LSPlugin';
import {
	FULL_TEXT_PROPERTY,
	applyPlan,
	changedCount,
	desiredPage,
	idValue,
	joinBlock,
	keysForId,
	mergeBlock,
	pageIndex,
	ownsPage,
	pageProperties,
	planFullText,
	planPage,
	propertiesBlock,
	propertyQueries,
	splitBlock,
	textBlocks,
	updatedProperties,
	type Block,
	type PageEditor,
	type PageRef
} from '../../core/logseq.ts';
import { ID_PROPERTY, TEXT_ID_PROPERTY, fullText } from '../../core/markdown.ts';
import { TEXT_FOLDER, folderFor, placeName } from '../../core/naming.ts';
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
	private readonly texts: Map<string, PageRef>;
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
	}

	async write(note: SyncedNote): Promise<WriteOutcome> {
		await this.checkGraph();
		const { server } = this.settings;
		const id = idValue(note.key);
		const properties = pageProperties(note, server);
		let name = this.pages.get(id)?.name;
		let created = false;
		if (!name) {
			const folder = folderFor(note, this.settings.folder, this.settings.typeFolders);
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
		return {
			status: created ? 'created' : changed || operations.length ? 'updated' : 'unchanged',
			link: name,
			highlights: changedCount(operations)
		};
	}

	private async writeProperties(page: string, property: string, blocks: Block[], properties: Map<string, string>): Promise<boolean> {
		const block = propertiesBlock(blocks, property);
		if (block) {
			const content = updatedProperties(block.content, properties);
			if (content === null) return false;
			await logseq.Editor.updateBlock(block.uuid, content);
		} else if (blocks.length) {
			await logseq.Editor.insertBlock(blocks[0].uuid, joinBlock('', properties), { sibling: true, before: true, focus: false });
		} else {
			await logseq.Editor.appendBlockInPage(page, joinBlock('', properties));
		}
		return true;
	}

	async hasText(key: string): Promise<boolean> {
		const page = this.texts.get(idValue(key));
		if (!page) return false;
		return (await pageBlocks(page.name)).some((block) => splitBlock(block.content).properties.has(FULL_TEXT_PROPERTY));
	}

	/** Saves the full text as `<namespace>/Full text/<name>` and links it from the Highlight Page. */
	async writeText(key: string, text: ItemText): Promise<void> {
		await this.checkGraph();
		const id = idValue(key);
		const note = this.pages.get(id);
		if (!note) return;
		let name = this.texts.get(id)?.name;
		if (!name) {
			const folder = `${this.settings.folder}/${TEXT_FOLDER}`;
			const placed = await this.place(folder, note.name.split('/').pop() ?? note.name, TEXT_ID_PROPERTY, key);
			name = placed.name;
			if (!placed.adopt) {
				const properties = new Map([[TEXT_ID_PROPERTY, id]]);
				if (text.url) properties.set('source', text.url);
				await this.createPage(name, TEXT_ID_PROPERTY, properties);
			}
			this.texts.set(id, { name });
		}
		const paragraphs = textBlocks(fullText(text, this.settings.server));
		const plan = planFullText(await pageBlocks(name), paragraphs);
		await this.checkGraph();
		for (const uuid of plan.remove) await logseq.Editor.removeBlock(uuid);
		for (const { uuid, content } of plan.release) await logseq.Editor.updateBlock(uuid, content);
		if (plan.add) {
			const parent = await logseq.Editor.appendBlockInPage(name, plan.add);
			if (!parent) throw new Error(`Logseq did not add the text to "${name}".`);
			await logseq.Editor.insertBatchBlock(parent.uuid, paragraphs.map((content) => ({ content })), { sibling: false });
		}
		const block = propertiesBlock(await pageBlocks(note.name), ID_PROPERTY);
		if (block) {
			const content = mergeBlock(block.content, splitBlock(block.content).body, new Map([['full-text', `[[${name}]]`]]), []);
			await logseq.Editor.updateBlock(block.uuid, content);
		}
	}
}
