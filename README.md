# ReadMeliora for Obsidian

Sync your [ReadMeliora](https://readmeliora.com) highlights into your Obsidian vault: one note per article, with your highlights and notes in reading order, kept up to date as you read.

Status: early development. Pairing and sync are not working yet; see `PLAN.md`.

## What it will do

- Pair the vault with a code from **Settings › Devices** in ReadMeliora. The vault can only read; revoke it there any time.
- Sync when Obsidian starts, every 30 minutes (adjustable), and on **Sync now**.
- Write one note per article in a folder you choose. The plugin only rewrites the section between its markers, so anything you write around it stays yours.
- Works on desktop and mobile.

## Develop

```sh
npm install
npm run dev     # rebuilds main.js on change
npm run build   # type-checks and builds a production main.js
```

To try it, copy or link `main.js` and `manifest.json` into `<vault>/.obsidian/plugins/readmeliora/` and turn the plugin on under **Settings › Community plugins**.

## Release

1. `npm version patch` (or `minor`) updates `manifest.json` and `versions.json`.
2. Push the tag, then create a GitHub release with the same tag and attach `main.js` and `manifest.json`.
