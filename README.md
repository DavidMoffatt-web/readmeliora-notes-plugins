# ReadMeliora for Obsidian

Sync your [ReadMeliora](https://readmeliora.com) highlights into your Obsidian vault: one note per article, with your highlights and notes in reading order, kept up to date as you read.

Status: beta. See `PLAN.md` for what is planned next.

## What it does

- Pairs the vault with a code from **Settings › Devices** in ReadMeliora. The vault can only read; revoke it there any time, or unpair from the plugin settings.
- Syncs when Obsidian starts, every 30 minutes (adjustable), and on **Sync now**.
- Writes one note per article (and one per web page you highlighted without saving it) in a folder you choose, with title, source, site, saved date and labels as properties. Notes are found by their `readmeliora-id` property, so you can rename or move them.
- Shows each highlight as a callout in its colour, with your note and tags beneath and a link back to ReadMeliora. Screenshot highlights are saved to your attachments folder and embedded.
- Only rewrites the section between its `%% readmeliora:start %%` and `%% readmeliora:end %%` markers, so anything you write around it stays yours.
- Works on desktop and mobile.

## Install

Until it is in the community directory: copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/readmeliora/` and turn the plugin on under **Settings › Community plugins**. Then pair it in the plugin's settings.

## Develop

```sh
npm install
npm run dev     # rebuilds main.js on change
npm run build   # type-checks and builds a production main.js
```

To try it, copy or link `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/readmeliora/` and turn the plugin on under **Settings › Community plugins**.

## Release

1. `npm version patch` (or `minor`) updates `manifest.json` and `versions.json`.
2. Push the tag, then create a GitHub release with the same tag and attach `main.js`, `manifest.json` and `styles.css`.
