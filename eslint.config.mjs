import js from '@eslint/js';
import obsidianmd from 'eslint-plugin-obsidianmd';
import regexp from 'eslint-plugin-regexp';
import tseslint from 'typescript-eslint';
import { rules } from './test/lint/rules.mjs';

const shipped = ['core/**/*.ts', 'obsidian/**/*.ts'];

export default tseslint.config(
	{ ignores: ['main.js', 'node_modules/', 'test/', '**/*.mjs', 'package-lock.json'] },
	// The rules of the check every release goes through in Obsidian's plugin directory.
	...obsidianmd.configs.recommended,
	{
		files: shipped,
		extends: [js.configs.recommended, tseslint.configs.recommended],
		plugins: { regexp, readmeliora: { rules } },
		languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
		rules: {
			'readmeliora/no-silent-catch': 'error',
			'readmeliora/own-key-lookup': 'error',
			'@typescript-eslint/no-floating-promises': 'error',
			'@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
			// Text from an article that makes one of these slow stops the whole app.
			'regexp/no-super-linear-backtracking': ['error', { report: 'potential' }],
			'regexp/no-super-linear-move': ['error', { report: 'potential' }]
		}
	}
);
