import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import test from 'node:test';

test('no regular expression looks behind, as an iPhone before iOS 16.4 cannot load the plugin then', () => {
	const files = globSync('{core,obsidian,logseq/src}/**/*.ts');
	assert.ok(files.length > 10);
	assert.deepEqual(
		files.filter((file) => /\(\?<[=!]/.test(readFileSync(file, 'utf8'))),
		[]
	);
});
