# ReadMeliora for Obsidian and Logseq

Two free plugins that sync your [ReadMeliora](https://readmeliora.com) highlights into your notes: one note (Obsidian) or page (Logseq) per article, with your highlights and notes in reading order, kept up to date as you read. They can also save the articles themselves, with their text. Sync goes one way, from ReadMeliora to your notes app.

![A note in Obsidian with the highlights of an article, each in its colour](https://raw.githubusercontent.com/DavidMoffatt-web/readmeliora-notes-plugins/main/docs/obsidian.png)

![A page in Logseq with the highlights of an article and a note under one](https://raw.githubusercontent.com/DavidMoffatt-web/readmeliora-notes-plugins/main/docs/logseq.png)

## Status

- **Obsidian: beta.** You may find bugs.
- **Logseq: alpha.** We don't use Logseq ourselves, so we depend on people who do to tell us what works, what doesn't, and whether the layout makes sense in Logseq at all.

Suggestions and bug reports are welcome for both: open an issue on this repository or email [support@readmeliora.com](mailto:support@readmeliora.com).

## Before you install

- **You need a ReadMeliora account.** It is free, and so are both plugins.
- **The plugins use the network.** They connect to `readmeliora.com` to fetch your highlights, labels, screenshot images and, if you turn it on, article text. Pictures in article text and cover pictures are links to the original sites, which your notes app loads from them. Nothing from your vault or graph is sent. The only thing sent from your side is what pairing needs (the pairing code and the vault or graph name), the unpair request, and the device key and sync position that come with each fetch.
- What ReadMeliora keeps about your account is in its [privacy policy](https://readmeliora.com/privacy). The plugins themselves collect no usage data.
- A paired vault or graph can only read. Revoke it at any time under **Settings › Apps & devices** in ReadMeliora.

## Code, tags and links in saved text

Code in saved text is made harmless before it is written, so that a saved page does not run anything in your notes app. The same goes for HTML tags other than plain ones such as a table's, and for links that open an app instead of a web page: they show as text. Because of this, the text can hold an invisible character, and a code block can lose its language.

## What both do

- Sync when the app opens, on a timer (5 minutes to 5 hours, or off) and on **Sync now** (in Obsidian's side bar, Logseq's toolbar, and the command palette).
- Put new notes in a folder (Obsidian) or page namespace (Logseq) you choose: **Highlight notes** under `Highlights/`, **Library notes** under `Library/`.
- Let you choose what is saved, with three settings:
  - **Highlights** (on): one note for each article with highlights.
  - **Full text of highlighted articles** (off): saves those articles as Library notes, with their text.
  - **Sync all items** (off): saves everything in your Inbox, Library and Archive as Library notes, with its text. The full text setting is always on while this is.
- Fill Library notes in over time: ReadMeliora gives up to 1,000 texts a day. A note whose text has not arrived says so, and one for an article with no text links to it in ReadMeliora. When an article has both notes, the `full-text` property of one and the `highlights` property of the other link them.
- Record title, source, site, type, labels, saved date, cover picture, word count, status (`inbox`, `library` or `archive`) and a link back to ReadMeliora as properties. A `status` you set to something else is left as it is. These properties are fixed: the templates do not change them.
- Never remove anything you added. A note whose synced part has lost its end marker (Obsidian) is left alone and reported, and a block with your blocks under it is kept (Logseq).
- One note that cannot be written does not stop the rest; it is tried again on the next two syncs, then once a day, and whenever you choose Sync now.
- Find notes by their ReadMeliora id, so you can rename and move them.
- Update highlights in place. A highlight deleted in ReadMeliora is removed, or kept if you prefer.
- Choose what syncs: by label (both kinds of note), or only articles whose highlights have notes (Highlight notes only). The filters decide which notes are made; notes you already have keep updating and are never deleted by them.
- Fetch an article's text again only when it changes, and say when it was too long to send whole. Turning a setting on also goes through what you already have.
- Handle an article deleted in ReadMeliora as you choose: remove its Library note, unless you have written in it, or keep it with the status `deleted`. A Library note you have written in is always kept.
- Optionally add a line to today's daily note or journal after a sync, with links to at most 20 notes.
- **Resync this note** (or page) and **Resync all** rewrite from ReadMeliora. **Resync all** also applies changed templates and filters. An article's text is only fetched again if it changed, or if you deleted its Library note.
- Templates in Nunjucks (Jinja2 syntax).

## Install: Obsidian

With [BRAT](https://github.com/TfTHacker/obsidian42-brat): choose **Add beta plugin** and give it this repository's address.

By hand: from the latest release on this repository, download `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/readmeliora/`, then turn the plugin on under **Settings › Community plugins**.

Then, in the plugin's settings, choose **Get a code**. ReadMeliora opens in your browser: get a pairing code there, enter it in the plugin and choose **Pair**.

Works on desktop and mobile. Each highlight is a callout in its colour. The plugin only rewrites the section between `%% readmeliora:start %%` and `%% readmeliora:end %%`; what you write around it stays yours. If you have written inside a Library note's section and a newer text arrives, your version is kept below it.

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

Nothing in your vault is moved or renamed: notes are found by their id wherever they are, and new ones go in `Highlights/` and `Library/`. Needs Obsidian 1.6.6 or later.

## Develop

Needs Node 22.18 or later.

```sh
npm install
npm test          # tests for the shared code
npm run build     # type-checks and builds main.js and logseq/dist/
npm run package   # build, then build/logseq-readmeliora.zip
npm run dev       # rebuilds on change
npm run test:obsidian   # the plugin in the real Obsidian
npm run test:logseq     # and in the real Logseq
```

The last two need Linux with `xvfb` and Playwright. They download the apps once, use an empty vault or graph and a stand-in for ReadMeliora, and leave screenshots in `readmeliora-apps/run` in the temporary folder. `OBSIDIAN_VERSION` and `LOGSEQ_VERSION` pick another version.

`core/` holds the shared logic with no Obsidian or Logseq imports, `obsidian/` the Obsidian plugin, `logseq/` the Logseq plugin. Obsidian's `manifest.json`, `main.js` and `styles.css` stay at the root, as its directory needs.

## Release

1. `npm version patch` (or `minor`) updates every version number. The tag must be the bare version, such as `0.3.0`.
2. Push the tag. The release workflow builds both plugins and attaches them to a GitHub release.
