import { builtinModules } from 'node:module';
import esbuild from 'esbuild';

const production = process.argv[2] === 'production';

const context = await esbuild.context({
	entryPoints: ['obsidian/main.ts'],
	bundle: true,
	external: [
		'obsidian',
		'electron',
		'@codemirror/*',
		'@lezer/*',
		...builtinModules,
		...builtinModules.map((name) => `node:${name}`)
	],
	format: 'cjs',
	// Obsidian mobile has no Node, so packages give their browser builds.
	platform: 'browser',
	target: 'es2020',
	logLevel: 'info',
	sourcemap: production ? false : 'inline',
	treeShaking: true,
	minify: production,
	outfile: 'main.js'
});
if (production) {
	await context.rebuild();
	await context.dispose();
} else {
	await context.watch();
}
