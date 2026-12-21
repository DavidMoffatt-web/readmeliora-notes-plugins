# Plan: Obsidian and Logseq plugins (Highlights into notes)

Terms follow `CONTEXT.md`. Server changes live in the ReadMeliora repo, whose `docs/adr/0001-obsidian-vaults-are-read-only-devices.md` records the pairing decision.

## Where it lives

- Both plugins in this repo: shared code in `core/`, Obsidian in `obsidian/` (its `manifest.json` at the root), Logseq in `logseq/`. One version number and one release for both.
- Both are free and open source (MIT).
- Release: GitHub release first (BRAT for Obsidian, load unpacked for Logseq), then the Obsidian directory and the Logseq marketplace, which need the repo public.
- Obsidian runs on desktop and mobile (`isDesktopOnly: false`). Logseq targets file-based graphs.

## Pairing

- A Vault or a Graph is a Paired Device (model `obsidian` or `logseq`) with a read-only Device Key, paired with a Pairing Code from Settings › Devices.
- Revoked or disconnected: notes stay, syncing stops, the plugin says so. Pairing again adopts existing notes by their id.
- The Logseq plugin keeps pairing and sync position for each Graph.

## Sync

- One-way, ReadMeliora → notes app.
- On open, every 30 minutes (5 minutes to 5 hours, or off), and on "Sync now".
- A "changes since cursor" feed returns changed Items with their full Highlight lists.
- A note that cannot be written is asked for by itself (`?note=`) after the feed, never by rewinding the feed: three tries, then once a day, or on Sync now.
- Filters (Labels, only Items with notes) are applied by the plugin and only decide which notes are made.

## Notes

- Highlight Notes: one per Item with Highlights, or per page address for Page Highlights, under `Highlights/` in the chosen folder or namespace.
- Library Notes: one per Item under `Library/`, with its details and text, for highlighted articles or, with "Sync all items", every Item in the Inbox, Library and Archive.
- Found by the `readmeliora-id` or `readmeliora-text-id` property, never by name.
- Obsidian rewrites the Managed Section. Logseq keeps one block per Highlight and updates it in place.
- Default layout is fixed; users may change the name, header and highlight templates (Nunjucks). Properties are fixed, not templated, in 0.3.0. Where Nunjucks cannot run, the default layout is written without it.
- Nothing the user added is removed: an Obsidian note with a start marker and no end marker is left alone; a Logseq block with anything of the user's under it is kept.
- A line in the Daily Note or Journal after a sync, optionally, with at most 20 links.
- Turning more on goes through everything once from an empty cursor; turning something off never does.

## Deletions

- Highlight deleted in ReadMeliora: removed by default. "Keep" moves it below the Managed Section (Obsidian), or marks the block and leaves it (Logseq).
- Item deleted in ReadMeliora: the Highlight Note stays and is marked. The Library Note goes to the trash, unless the user wrote in it or chose "Keep"; then it stays with the status `deleted`.

## Later

- Screenshot images copied into Logseq graphs.
- Logseq database graphs, once they leave beta.
