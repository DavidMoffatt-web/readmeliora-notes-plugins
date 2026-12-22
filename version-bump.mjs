import { readFileSync, writeFileSync } from 'node:fs';

const targetVersion = process.env.npm_package_version;
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const write = (path, value) => writeFileSync(path, JSON.stringify(value, null, '\t') + '\n');

const manifest = read('manifest.json');
manifest.version = targetVersion;
write('manifest.json', manifest);

const versions = read('versions.json');
versions[targetVersion] = manifest.minAppVersion;
write('versions.json', versions);

const logseq = read('logseq/package.json');
logseq.version = targetVersion;
write('logseq/package.json', logseq);
