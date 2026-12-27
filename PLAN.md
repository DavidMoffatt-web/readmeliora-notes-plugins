# Plan: Obsidian plugin (Highlights into notes)

Server changes live in the ReadMeliora repo, whose `docs/adr/0001-obsidian-vaults-are-read-only-devices.md` records the pairing decision.

## Where it lives

- The Obsidian plugin is in this repo: `core/` and `obsidian/`, with `manifest.json` at the root. The Logseq plugin has its own, `readmeliora-logseq`, with a copy of `core/`; this repo is where `core/` is changed and tested. Each has its own version number and releases.
- Both are free and open source (MIT).
- Runs on desktop and mobile (`isDesktopOnly: false`).

## Pairing

- A Vault is a Paired Device (model `obsidian`) with a read-only Device Key, paired with a Pairing Code from Settings › Devices.
- Revoked or disconnected: notes stay, syncing stops, the plugin says so. Pairing again adopts existing notes by their id.

## Sync

- One-way, ReadMeliora → Obsidian.
- On open, every 30 minutes (5 minutes to 5 hours, or off), and on "Sync now".
- A "changes since cursor" feed returns changed Items with their full Highlight lists.
- A note that cannot be written is asked for by itself (`?note=`) after the feed, never by rewinding the feed: three tries, then once a day, or on Sync now.
- Filters (Labels, only Items with notes) are applied by the plugin and only decide which notes are made.

## Notes

- Highlight Notes: one per Item with Highlights, or per page address for Page Highlights, under `Highlights/` in the chosen folder.
- Library Notes: one per Item under `Library/`, with its details and text, for highlighted articles or, with "Sync all items", every Item in the Inbox, Library and Archive.
- Found by the `readmeliora-id` or `readmeliora-text-id` property, never by name.
- The plugin rewrites the Managed Section.
- Default layout is fixed; users may change the name, header and highlight templates (Nunjucks). Properties are fixed, not templated, in 0.3.0. Where Nunjucks cannot run, the default layout is written without it.
- Nothing the user added is removed: a note with a start marker and no end marker is left alone.
- A line in the Daily Note after a sync, optionally, with at most 20 links.
- Turning more on goes through everything once from an empty cursor; turning something off never does.

## Deletions

- Highlight deleted in ReadMeliora: removed by default. "Keep" moves it below the Managed Section.
- Item deleted in ReadMeliora: the Highlight Note stays and is marked. The Library Note goes to the trash, unless the user wrote in it or chose "Keep"; then it stays with the status `deleted`.
