// Zips the built Logseq plugin as a GitHub release and the Logseq marketplace expect it: one folder
// holding package.json, the icon, the README, the licence and dist/.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const staging = 'build/logseq-readmeliora';
rmSync('build', { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
for (const file of ['package.json', 'icon.svg', 'README.md', 'dist']) {
	cpSync(`logseq/${file}`, `${staging}/${file}`, { recursive: true });
}
cpSync('LICENSE', `${staging}/LICENSE`);
execFileSync('zip', ['-r', '-q', resolve('build/logseq-readmeliora.zip'), 'logseq-readmeliora'], { cwd: 'build', stdio: 'inherit' });
console.log('build/logseq-readmeliora.zip');
