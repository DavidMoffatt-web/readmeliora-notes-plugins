import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import { rules } from './lint/rules.mjs';

const faults = (name: string, code: string) =>
	new Linter().verify(code, [{ plugins: { ours: { rules } }, rules: { [`ours/${name}`]: 'error' } }] as Linter.Config[]).length;

test('no-silent-catch refuses a failure that is hidden', () => {
	for (const code of ['save().catch(() => {});', 'save().then(done, () => undefined);']) assert.equal(faults('no-silent-catch', code), 1, code);
	for (const code of ['save().catch((error) => show(error));', 'save().catch(() => { /* Closed already. */ });'])
		assert.equal(faults('no-silent-catch', code), 0, code);
});

test('own-key-lookup refuses a key from outside in a plain object', () => {
	for (const code of ["const TYPES = { png: 'image/png' }; TYPES[name];", 'const TYPES = { png: 1 }; Object.hasOwn(TYPES, name) ? TYPES[other] : 0;'])
		assert.equal(faults('own-key-lookup', code), 1, code);
	for (const code of [
		'const TYPES = { png: 1 }; function type(name) { if (!Object.hasOwn(TYPES, name)) return 0; return TYPES[name]; }',
		'const TYPES = { png: 1 }; for (const name of Object.keys(TYPES)) use(TYPES[name]);',
		"const TYPES = { png: 'image/png' }; Object.hasOwn(TYPES, name) ? TYPES[name] : '';", 'const seen = {}; seen[id];'
	])
		assert.equal(faults('own-key-lookup', code), 0, code);
});
