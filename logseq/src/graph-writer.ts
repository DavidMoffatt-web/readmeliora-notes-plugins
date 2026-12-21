// Writes Highlight Pages into the open graph, with the documented Editor and DB APIs.
import '@logseq/libs';
import type { BlockEntity } from '@logseq/libs/dist/LSPlugin';
import {
	FULL_TEXT_PROPERTY,
	applyPlan,
	changedCount,
	desiredPage,
	joinBlock,
	mergeBlock,
	pageIndex,
	pageProperties,
	planPage,
	propertyQueries,
	splitBlock,
	textBlocks,
	updatedProperties,
	type Block,
	type PageEditor,
	type PageRef
} from '../../core/logseq.ts';
import { ID_PROPERTY, TEXT_ID_PROPERTY } from '../../core/markdown.ts';
import { TEXT_FOLDER, folderFor, freeName } from '../../core/naming.ts';
import type { NoteWriter, WriteOutcome } from '../../core/sync.ts';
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

async function pageBlocks(name: string): Promise<Block[]> {
	return ((await logseq.Editor.getPageBlocksTree(name)) ?? []).map(toBlock);
}

/** The block holding the page's properties. */
function propertiesBlock(blocks: Block[]): Block | null {
	return blocks.find((block) => splitBlock(block.content).properties.has(ID_PROPERTY)) ?? null;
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
	private readonly pages: Map<string, PageRef>;
	private readonly texts: Map<string, PageRef>;
	readonly renderer: Renderer;

	private constructor(settings: Settings, graph: string, pages: Map<string, PageRef>, texts: Map<string, PageRef>) {
		this.settings = settings;
		this.graph = graph;
		this.pages = pages;
		this.texts = texts;
		this.renderer = new Renderer(settings.templates, LOGSEQ_HIGHLIGHT_TEMPLATE);
	}

	/** Finds the graph's pages by their ReadMeliora id, whatever they are called now. */
	static async open(settings: Settings, graph: string): Promise<GraphWriter> {
		return new GraphWriter(settings, graph, await findPages(ID_PROPERTY), await findPages(TEXT_ID_PROPERTY));
	}

	/** The user may switch graphs mid-sync; writing must stop then. */
	private async checkGraph(): Promise<void> {
		if ((await currentGraph()) !== this.graph) throw new Error('The graph was changed during the sync.');
	}

	exists(key: string): boolean {
		return this.pages.has(key);
	}

	private async newPageName(folder: string, name: string): Promise<string> {
		const free = await freeName(name, async (candidate) => (await logseq.Editor.getPage(`${folder}/${candidate}`)) !== null);
		return `${folder}/${free}`;
	}

	private async createPage(name: string, properties: Map<string, string>): Promise<void> {
		const page = await logseq.Editor.createPage(name, Object.fromEntries(properties), { redirect: false, createFirstBlock: false });
		if (!page) throw new Error(`Logseq did not make the page "${name}".`);
	}

	async write(note: SyncedNote): Promise<WriteOutcome> {
		await this.checkGraph();
		const { server } = this.settings;
		const existing = this.pages.get(note.key);
		const name = existing?.name ?? (await this.newPageName(folderFor(note, this.settings.folder, this.settings.typeFolders), this.renderer.name(note, server)));
		const properties = pageProperties(note, server);
		let changed = false;

		if (!existing) {
			await this.createPage(name, properties);
			this.pages.set(note.key, { name });
		}
		const blocks = await pageBlocks(name);
		if (existing) changed = await this.writeProperties(name, blocks, properties);

		const operations = planPage(blocks, desiredPage(note, server, this.renderer), this.settings.deletedHighlights);
		await applyPlan(operations, pageEditor(name));
		return {
			status: !existing ? 'created' : changed || operations.length ? 'updated' : 'unchanged',
			link: name,
			highlights: changedCount(operations)
		};
	}

	private async writeProperties(page: string, blocks: Block[], properties: Map<string, string>): Promise<boolean> {
		const block = propertiesBlock(blocks);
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

	/** Saves the full text as `<namespace>/Full text/<name>` and links it from the Highlight Page. */
	async writeText(key: string, text: ItemText): Promise<void> {
		await this.checkGraph();
		const note = this.pages.get(key);
		if (!note) return;
		let name = this.texts.get(key)?.name;
		if (!name) {
			name = await this.newPageName(`${this.settings.folder}/${TEXT_FOLDER}`, note.name.split('/').pop() ?? note.name);
			const properties = new Map([[TEXT_ID_PROPERTY, key]]);
			if (text.url) properties.set('source', text.url);
			await this.createPage(name, properties);
			this.texts.set(key, { name });
		}
		for (const block of await pageBlocks(name)) {
			if (splitBlock(block.content).properties.has(FULL_TEXT_PROPERTY)) await logseq.Editor.removeBlock(block.uuid);
		}
		const paragraphs = textBlocks(text.markdown);
		if (paragraphs.length) {
			const parent = await logseq.Editor.appendBlockInPage(name, joinBlock('Full text', new Map([[FULL_TEXT_PROPERTY, 'true']])));
			if (!parent) throw new Error(`Logseq did not add the text to "${name}".`);
			await logseq.Editor.insertBatchBlock(parent.uuid, paragraphs.map((content) => ({ content })), { sibling: false });
		}
		const blocks = await pageBlocks(note.name);
		const block = propertiesBlock(blocks);
		if (block) {
			const content = mergeBlock(block.content, splitBlock(block.content).body, new Map([['full-text', `[[${name}]]`]]), []);
			await logseq.Editor.updateBlock(block.uuid, content);
		}
	}
}
