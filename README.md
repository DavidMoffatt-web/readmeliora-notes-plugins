# ReadMeliora for Obsidian

A free plugin for [ReadMeliora](https://readmeliora.com), a read-later app. It needs a ReadMeliora account, which is free too: [create one](https://readmeliora.com/signup). It syncs your highlights into your vault: one note per article, with your highlights and notes in reading order, kept up to date as you read. It can also save the articles themselves, with their text. Sync goes one way, from ReadMeliora to Obsidian.

![A note in Obsidian with the highlights of an article, each in its colour](https://raw.githubusercontent.com/DavidMoffatt-web/readmeliora-obsidian/main/docs/obsidian.png)

**Beta.** You may find bugs. Suggestions and bug reports are welcome: open an issue on this repository or email [support@readmeliora.com](mailto:support@readmeliora.com).

Use Logseq? See [ReadMeliora for Logseq](https://github.com/DavidMoffatt-web/readmeliora-logseq).

## Before you install

- **You need a ReadMeliora account.** It is free, and so is the plugin.
- **The plugin uses the network.** It connects to `readmeliora.com` to fetch your highlights, labels, screenshot images and, if you turn it on, article text. Pictures in article text and cover pictures are links to the original sites, which Obsidian loads from them. Nothing from your vault is sent. The only thing sent from your side is what pairing needs (the pairing code and the vault name), the unpair request, and the device key and sync position that come with each fetch.
- What ReadMeliora keeps about your account is in its [privacy policy](https://readmeliora.com/privacy). The plugin itself collects no usage data.
- A paired vault can only read. Revoke it at any time under **Settings › Apps & devices** in ReadMeliora.

## Code, tags and links in saved text

Code in saved text is made harmless before it is written, so that a saved page does not run anything in Obsidian. The same goes for HTML tags other than plain ones such as a table's, and for links that open an app instead of a web page: they show as text. Because of this, the text can hold an invisible character, and a code block can lose its language.

## What it does

- Sync when the app opens, on a timer (5 minutes to 5 hours, or off) and on **Sync now** (in the side bar and the command palette).
- Put new notes in a folder you choose: **Highlight notes** under `Highlights/`, **Library notes** under `Library/`.
- Let you choose what is saved, with three settings:
  - **Highlights** (on): one note for each article with highlights.
  - **Full text of highlighted articles** (off): saves those articles as Library notes, with their text.
  - **Sync all items** (off): saves everything in your Inbox, Library and Archive as Library notes, with its text. The full text setting is always on while this is.
- Fill Library notes in over time: ReadMeliora gives up to 1,000 texts a day. A note whose text has not arrived says so, and one for an article with no text links to it in ReadMeliora. When an article has both notes, the `full-text` property of one and the `highlights` property of the other link them.
- Record title, source, site, type, labels, saved date, cover picture, word count, status (`inbox`, `library` or `archive`) and a link back to ReadMeliora as properties. A `status` you set to something else is left as it is. These properties are fixed: the templates do not change them.
- Never remove anything you added. A note whose synced part has lost its end marker is left alone and reported.
- One note that cannot be written does not stop the rest; it is tried again on the next two syncs, then once a day, and whenever you choose Sync now.
- Find notes by their ReadMeliora id, so you can rename and move them.
- Update highlights in place. A highlight deleted in ReadMeliora is removed, or kept if you prefer.
- Choose what syncs: by label (both kinds of note), or only articles whose highlights have notes (Highlight notes only). The filters decide which notes are made; notes you already have keep updating and are never deleted by them.
- Fetch an article's text again only when it changes, and say when it was too long to send whole. Turning a setting on also goes through what you already have.
- Handle an article deleted in ReadMeliora as you choose: remove its Library note, unless you have written in it, or keep it with the status `deleted`. A Library note you have written in is always kept.
- Optionally add a line to today's daily note after a sync, with links to at most 20 notes.
- **Resync this note** and **Resync all** rewrite from ReadMeliora. **Resync all** also applies changed templates and filters. An article's text is only fetched again if it changed, or if you deleted its Library note.
- Templates in Nunjucks (Jinja2 syntax).

## Install

From [its page in the Obsidian directory](https://community.obsidian.md/plugins/readmeliora), choose **Add to Obsidian**. Or, in Obsidian, open **Settings › Community plugins › Browse** and search for ReadMeliora.

By hand: from the latest release on this repository, download `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/readmeliora/`, then turn the plugin on under **Settings › Community plugins**.

Then, in the plugin's settings, choose **Create account** if you have none yet, and **Get a code**. ReadMeliora opens in your browser: get a pairing code there, enter it in the plugin and choose **Pair**.

Works on desktop and mobile. Each highlight is a callout in its colour. The plugin only rewrites the section between `%% readmeliora:start %%` and `%% readmeliora:end %%`; what you write around it stays yours. If you have written inside a Library note's section and a newer text arrives, your version is kept below it.

## Templates

Three templates: the **name** of new notes (default `{{ title }}`), a **header** at the top of the synced part (empty by default) and each **highlight**. An empty template means the default, shown in the settings; a custom template only replaces the text it covers, not the properties. A template with a mistake does not stop the sync: the default is used and you are told once. A line that ends with a `{% … %}` tag is joined to the next line's output; use `{{ 'x' if y }}` inside a line.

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
| `note` | Your note |
| `tags` | List of highlight tags |
| `color` | `yellow`, `green`, `blue` or `pink` |
| `page` | PDF page, or empty |
| `url` | The highlight in ReadMeliora |
| `createdAt`, `updatedAt` | ISO times |
| `image` | Saved screenshot file name, or empty |
| `isScreenshot` | True for a screenshot highlight |

Filters: `quote` puts `> ` before each line, `date` gives `YYYY-MM-DD`, plus Nunjucks' own.

## Upgrading from 0.2.0

Nothing in your vault is moved or renamed: notes are found by their id wherever they are, and new ones go in `Highlights/` and `Library/`. Needs Obsidian 1.6.6 or later.

## Develop

Needs Node 22.18 or later.

```sh
npm install
npm test          # tests
npm run lint      # refuses code that broke before (test/lint/, eslint.config.mjs)
npm run lint:prune # after you fix some of the old ones that eslint-suppressions.json counts
npm run build     # type-checks and builds main.js
npm run dev       # rebuilds on change
npm run test:obsidian   # the plugin in the real Obsidian
```

The last one needs Linux with `xvfb` and Playwright. It downloads Obsidian once, uses an empty vault and a stand-in for ReadMeliora, and leaves screenshots in `readmeliora-apps/run` in the temporary folder. `OBSIDIAN_VERSION` picks another version.

`core/` holds the logic with no Obsidian imports, and `obsidian/` the plugin. The [Logseq plugin](https://github.com/DavidMoffatt-web/readmeliora-logseq) has a copy of `core/`: change it here, then update the copy there. `manifest.json`, `main.js` and `styles.css` stay at the root, as Obsidian's directory needs.

## Release

1. `npm version patch` (or `minor`) updates every version number. The tag must be the bare version, such as `0.3.0`.
2. Push the tag. The release workflow builds the plugin and attaches it to a GitHub release.
