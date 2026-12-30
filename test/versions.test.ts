import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name: string) => JSON.parse(readFileSync(name, 'utf8')) as Record<string, string>;

test('every file names the same version, and the same least Obsidian version for it', () => {
	const { version, minAppVersion } = read('manifest.json');
	assert.equal(read('package.json').version, version);
	assert.equal(read('package-lock.json').version, version);
	assert.equal(read('versions.json')[version], minAppVersion);
});
