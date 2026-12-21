// Just enough of Logseq, in memory, for the graph writer.
import type { Block } from '../../core/logseq.ts';

export function fakeGraph() {
	const pages = new Map<string, { name: string; blocks: Block[] }>();
	let next = 0;
	const make = (content: string): Block => ({ uuid: `u${(next += 1)}`, content, children: [] });
	const page = (name: string) => pages.get(name.toLowerCase());
	const find = (uuid: string, list: Block[]): { list: Block[]; index: number } | null => {
		for (const [index, block] of list.entries()) {
			if (block.uuid === uuid) return { list, index };
			const inside = find(uuid, block.children);
			if (inside) return inside;
		}
		return null;
	};
	const at = (uuid: string) => {
		for (const { blocks } of pages.values()) {
			const found = find(uuid, blocks);
			if (found) return found;
		}
		throw new Error(`no block ${uuid}`);
	};
	const Editor = {
		getPage: async (name: string) => page(name) ?? null,
		createPage: async (name: string) => {
			pages.set(name.toLowerCase(), { name, blocks: [] });
			return { name };
		},
		deletePage: async (name: string) => void pages.delete(name.toLowerCase()),
		getPageBlocksTree: async (name: string) => structuredClone(page(name)?.blocks ?? []),
		appendBlockInPage: async (name: string, content: string) => {
			const block = make(content);
			page(name)?.blocks.push(block);
			return block;
		},
		insertBlock: async (uuid: string, content: string, { sibling, before }: { sibling: boolean; before: boolean }) => {
			const { list, index } = at(uuid);
			const block = make(content);
			if (sibling) list.splice(before ? index : index + 1, 0, block);
			else list[index].children.push(block);
			return block;
		},
		insertBatchBlock: async (uuid: string, batch: { content: string }[]) => {
			const { list, index } = at(uuid);
			list[index].children.push(...batch.map(({ content }) => make(content)));
		},
		updateBlock: async (uuid: string, content: string) => {
			const { list, index } = at(uuid);
			list[index].content = content;
		},
		removeBlock: async (uuid: string) => {
			const { list, index } = at(uuid);
			list.splice(index, 1);
		}
	};
	/** Every page whose first block holds the property, as the two queries would find it. */
	const datascriptQuery = async (query: string) => {
		const property = /:(readmeliora-[\w-]+)/.exec(query)?.[1] ?? '';
		if (!query.includes('pre-block')) return [];
		return [...pages.values()].flatMap(({ name, blocks }) => {
			const line = blocks[0]?.content.split('\n').find((text) => text.startsWith(`${property}:: `));
			return line ? [[{ name }, { properties: { [property]: line.slice(property.length + 3) } }]] : [];
		});
	};
	const api = { Editor, DB: { datascriptQuery }, App: { getCurrentGraph: async () => ({ url: 'g' }) } };
	return { api, pages, page, Editor };
}
