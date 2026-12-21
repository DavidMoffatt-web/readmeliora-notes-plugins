# ReadMeliora for Obsidian and Logseq

Two free plugins that sync your [ReadMeliora](https://readmeliora.com) highlights into your notes: one note (Obsidian) or page (Logseq) per article, with your highlights and notes in reading order, kept up to date as you read. Sync goes one way, from ReadMeliora to your notes app.

Status: beta.

## Before you install

- **You need a ReadMeliora account.** It is free, and so are both plugins.
- **The plugins use the network.** They connect to `readmeliora.com` to fetch your highlights, labels, screenshot images and, if you turn it on, article text. Nothing from your vault or graph is sent. The only thing sent from your side is what pairing needs (the pairing code and the vault or graph name), the unpair request, and the device key and sync position that come with each fetch.
- A paired vault or graph can only read. Revoke it at any time under **Settings › Devices** in ReadMeliora.

## What both do

- Sync when the app opens, on a timer (5 minutes to 5 hours, or off) and on **Sync now** (in Obsidian's side bar, Logseq's toolbar, and the command palette).
- Put new notes in a folder (Obsidian) or page namespace (Logseq) you choose, sorted into Articles, PDFs, Books, Videos, Emails, Web pages and Other (can be turned off).
- Record title, source, site, type, labels, saved date, cover picture, word count and a link back to ReadMeliora as properties. These properties are fixed: the templates do not change them.
- Never remove anything you added. A note whose synced part has lost its end marker (Obsidian) is left alone and reported, and a block with your blocks under it is kept (Logseq).
- One note that cannot be written does not stop the rest; it is tried again on the next two syncs, then once a day, and whenever you choose Sync now.
- Find notes by their ReadMeliora id, so you can rename and move them.
- Update highlights in place. A highlight deleted in ReadMeliora is removed, or kept if you prefer.
- Choose what syncs: by label, or only articles whose highlights have notes. The filter decides which notes are made; notes you already have keep updating and are never deleted by it.
- Optionally save the full article text (fetched again when it changes, with a note when it was too long to send whole) as its own note under `Full text/`, linked from the highlights note's `full-text` property. Turning it on also fetches the text for the notes you already have. You can also add a line to today's daily note or journal after a sync.
- **Resync this note** (or page) and **Resync all** rewrite from ReadMeliora. **Resync all** also applies changed templates and filters.
- Templates in Nunjucks (Jinja2 syntax).

## Install: Obsidian

With [BRAT](https://github.com/TfTHacker/obsidian42-brat): choose **Add beta plugin** and give it this repository's address.

By hand: from the latest release on this repository, download `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/readmeliora/`, then turn the plugin on under **Settings › Community plugins**.

Then, in the plugin's settings, choose **Get a code**. ReadMeliora opens in your browser: get a pairing code there, enter it in the plugin and choose **Pair**.

Works on desktop and mobile. Each highlight is a callout in its colour. The plugin only rewrites the section between `%% readmeliora:start %%` and `%% readmeliora:end %%`; what you write around it stays yours.

## Install: Logseq

1. From the latest release, download `logseq-readmeliora.zip` and unzip it somewhere you will keep it.
2. In Logseq, turn on **Settings › Advanced › Developer mode**.
3. Open **Plugins**, choose **Load unpacked plugin** and pick the `logseq-readmeliora` folder.
4. In the plugin's settings, choose **Get a code**. ReadMeliora opens in your browser: get a pairing code there and enter it in **Pairing code**.

See [logseq/README.md](logseq/README.md) for how pages are laid out.

## Templates

Three templates: the **name** of new notes (default `{{ title }}`), a **header** at the top of the synced part (empty by default) and each **highlight**. An empty template means the default, shown in the Obsidian settings; a custom template only replaces the text it covers, not the properties. A template with a mistake does not stop the sync: the default is used and you are told once. A line that ends with a `{% … %}` tag is joined to the next line's output; use `{{ 'x' if y }}` inside a line.

Variables in the name and header templates, and in highlight templates as `item.<name>`:

| Variable | Meaning |
| --- | --- |
| `title` | Title |
| `url` | Source address |
| `site` | Site |
| `type` | `article`, `pdf`, `book`, `video`, `email`, `other` or empty |
| `savedAt` | When saved (ISO time) |
| `labels` | List of label names |
| `picture` | Cover picture address |
| `wordCount` | Word count |
| `readmelioraUrl` | The article in ReadMeliora |
| `removed` | True when it was deleted in ReadMeliora |
| `highlightCount` | Number of highlights |

Variables in the highlight template:

| Variable | Meaning |
| --- | --- |
| `text` | The highlighted text |
| `note` | Your note (in Logseq the note also gets a child block of its own) |
| `tags` | List of highlight tags |
| `color` | `yellow`, `green`, `blue` or `pink` |
| `page` | PDF page, or empty |
| `url` | The highlight in ReadMeliora |
| `createdAt`, `updatedAt` | ISO times |
| `image` | Saved screenshot file name (Obsidian), or empty |
| `isScreenshot` | True for a screenshot highlight |

Filters: `quote` puts `> ` before each line, `date` gives `YYYY-MM-DD`, plus Nunjucks' own.

## Upgrading from 0.2.0

Folders by type stays off, so new notes keep going where they did; turn it on in the settings. Needs Obsidian 1.5.7 or later.

## Develop

Needs Node 22.18 or later.

```sh
npm install
npm test          # tests for the shared code
npm run build     # type-checks and builds main.js and logseq/dist/
npm run package   # build, then build/logseq-readmeliora.zip
npm run dev       # rebuilds on change
```

`core/` holds the shared logic with no Obsidian or Logseq imports, `obsidian/` the Obsidian plugin, `logseq/` the Logseq plugin. Obsidian's `manifest.json`, `main.js` and `styles.css` stay at the root, as its directory needs.

## Release

1. `npm version patch` (or `minor`) updates every version number. The tag must be the bare version, such as `0.3.0`.
2. Push the tag. The release workflow builds both plugins and attaches them to a GitHub release.
