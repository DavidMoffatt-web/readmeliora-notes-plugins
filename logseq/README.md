# ReadMeliora for Logseq

Syncs your [ReadMeliora](https://readmeliora.com) highlights into your graph, one page per article. One way, from ReadMeliora to Logseq. Free; needs a free ReadMeliora account.

**Network use:** the plugin connects to `readmeliora.com` to fetch your highlights. Nothing from your graph is sent; only what pairing needs.

Made for **file-based graphs** (Markdown). The database version of Logseq is still in beta and is not supported.

## Set up

In the plugin's settings, choose **Get a code**. ReadMeliora opens in your browser: get a pairing code there and enter it in **Pairing code**. The graph that is open is paired; pair each graph you want to sync.

## Commands

In the command palette: Get a pairing code, Sync now, Resync this page, Resync all, Show my labels, Show connection, Unpair this graph, and Reset. There is also a sync button in the toolbar.

**Reset** deletes every page the plugin made, including anything you wrote on them. It asks you to run it twice.

## How pages are laid out

- Pages are named under `ReadMeliora/`, for example `ReadMeliora/Articles/On slow mornings`, with page properties (`readmeliora-id::`, `full-title::`, `source::`, `site::`, `type::`, `labels::`, `saved::`, `cover::`, `word-count::`, `readmeliora::`). The title is in `full-title::` because `title::` would rename the page.
- Each highlight is one block: its `readmeliora-highlight::` property first, then the quoted text, an empty line, and the link and tags. Your note is a block under it. The plugin rewrites those two; blocks and properties you add are left alone.
- A highlight deleted in ReadMeliora is removed, unless you choose to keep it (marked `readmeliora-deleted:: true`) or you have added blocks under it or under its note. A cleared note with blocks under it is emptied, not removed.
- Properties are fixed; templates change only the header and highlight blocks and the page name. An empty template setting means the default, which for a highlight is the quoted text, then an empty line, then `Page N · [Open in ReadMeliora](…)`, then `Tags: …`.
- Full text that you have added to is kept when a newer text is written beside it.
- A graph keeps the ReadMeliora address it paired with.
- Screenshot highlights link to ReadMeliora; the image is not copied into the graph.
