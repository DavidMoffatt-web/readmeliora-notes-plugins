# ReadMeliora for Logseq

Syncs your [ReadMeliora](https://readmeliora.com) highlights, and if you like the articles themselves, into your graph. One way, from ReadMeliora to Logseq. Free; needs a free ReadMeliora account.

![A page in Logseq with the highlights of an article and a note under one](https://raw.githubusercontent.com/DavidMoffatt-web/readmeliora-notes-plugins/main/docs/logseq.png)

**Alpha.** We don't use Logseq ourselves, so tell us what works, what doesn't, and whether the layout makes sense in Logseq at all. Suggestions and bug reports are welcome at [support@readmeliora.com](mailto:support@readmeliora.com).

**Network use:** the plugin connects to `readmeliora.com` to fetch your highlights and, if you turn it on, article text. Pictures are links to the original sites. Nothing from your graph is sent; only what pairing needs.

Made for **file-based graphs** (Markdown). The database version of Logseq is still in beta and is not supported.

## Set up

In the plugin's settings, choose **Get a code**. ReadMeliora opens in your browser: get a pairing code there and enter it in **Pairing code**. The graph that is open is paired; pair each graph you want to sync.

## What is saved

- **Highlights** (on): one page for each article with highlights, under `ReadMeliora/Highlights/`.
- **Full text of highlighted articles** (off): saves those articles under `ReadMeliora/Library/`.
- **Sync all items** (off): saves everything in your Inbox, Library and Archive under `ReadMeliora/Library/`, with its text. Full text is always on while this is. ReadMeliora gives up to 1,000 texts a day; the rest follow on later days.

## Commands

In the command palette: Get a pairing code, Sync now, Resync this page, Resync all, Show my labels, Show connection, Unpair this graph, and Reset. There is also a sync button in the toolbar.

**Reset** deletes every page the plugin made, including anything you wrote on them. It asks you to run it twice.

## How pages are laid out

- Highlight pages are named like `ReadMeliora/Highlights/On slow mornings`, with page properties (`readmeliora-id::`, `full-title::`, `source::`, `site::`, `type::`, `labels::`, `saved::`, `cover::`, `word-count::`, `readmeliora::`, `status::`). Library pages, like `ReadMeliora/Library/On slow mornings`, have the same, with `readmeliora-text-id::` as their id. When an article has both, `full-text::` and `highlights::` link them. A `status::` you set to something other than `inbox`, `library`, `archive` or `deleted` is left as it is. The title is in `full-title::` because `title::` would rename the page.
- Each highlight is one block: its `readmeliora-highlight::` property first, then the quoted text, an empty line, and the link and tags. Your note is a block under it. The plugin rewrites those two; blocks and properties you add are left alone.
- A highlight deleted in ReadMeliora is removed, unless you choose to keep it (marked `readmeliora-deleted:: true`) or you have added blocks under it or under its note. A cleared note with blocks under it is emptied, not removed.
- Properties are fixed; templates change only the header and highlight blocks and the page name. An empty template setting means the default, which for a highlight is the quoted text, then an empty line, then `Page N · [Open in ReadMeliora](…)`, then `Tags: …`.
- A Library page's text is under a **Full text** block. Until it arrives, a block says so; an article with no text has a link to it instead. Full text that you have added to is kept when a newer text is written beside it.
- An article deleted in ReadMeliora has its Library page deleted, unless you have written on it or choose to keep it; a page that stays is marked `status:: deleted`.
- A graph keeps the ReadMeliora address it paired with.
- Screenshot highlights link to ReadMeliora; the image is not copied into the graph.
