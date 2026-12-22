import { copyFileSync, mkdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import esbuild from 'esbuild';

const production = process.argv[2] === 'production';

const shared = {
	bundle: true,
	// Both run in a browser-like app (Obsidian mobile has no Node), so packages give their browser builds.
	platform: 'browser',
	target: 'es2020',
	logLevel: 'info',
	sourcemap: production ? false : 'inline',
	treeShaking: true,
	minify: production
};

const builds = [
	{
		...shared,
		entryPoints: ['obsidian/main.ts'],
		external: [
			'obsidian',
			'electron',
			'@codemirror/*',
			'@lezer/*',
			...builtinModules,
			...builtinModules.map((name) => `node:${name}`)
		],
		format: 'cjs',
		outfile: 'main.js'
	},
	{
		...shared,
		entryPoints: ['logseq/src/index.ts'],
		format: 'iife',
		outfile: 'logseq/dist/index.js'
	}
];

mkdirSync('logseq/dist', { recursive: true });
copyFileSync('logseq/src/index.html', 'logseq/dist/index.html');

for (const options of builds) {
	const context = await esbuild.context(options);
	if (production) {
		await context.rebuild();
		await context.dispose();
	} else {
		await context.watch();
	}
}
