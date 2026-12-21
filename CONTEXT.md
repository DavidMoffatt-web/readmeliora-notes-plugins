# ReadMeliora plugins for Obsidian and Logseq

Brings a user's ReadMeliora Highlights, and optionally their Items with their text, into an Obsidian vault or a Logseq graph, kept up to date in one direction: ReadMeliora to the notes app. Terms shared with ReadMeliora keep ReadMeliora's meaning.

## Language

### Shared with ReadMeliora

**Item**:
Anything saved in ReadMeliora: a web article, newsletter, PDF or other document.
_Avoid_: Article (as a generic term), document, entry

**Label**:
A user-named tag on an Item.
_Avoid_: Tag (Highlights have tags; Items have Labels), folder, collection

**Highlight**:
A passage (or region) of an Item the user marked, optionally with a note.
_Avoid_: Annotation, mark

**Page Highlight**:
A Highlight made on a live web page with the browser extension, without saving that page as an Item.
_Avoid_: Web highlight, loose highlight

**Highlight Tombstone**:
The record that a Highlight was deleted, kept so Paired Devices can remove their copy.
_Avoid_: Soft delete, deletion log

**Paired Device**:
Something linked to a ReadMeliora account with a Pairing Code: a Supernote, a Vault or a Graph.
_Avoid_: Client, installation, integration

**Pairing Code**:
A short-lived code shown in ReadMeliora's Settings › Devices that the user enters in the plugin to pair the Vault or Graph.
_Avoid_: Login code, OTP

**Device Key**:
The credential a Paired Device uses to talk to ReadMeliora; revocable per device. A Vault's or Graph's Device Key can only read.
_Avoid_: API key (that is the user's personal key), token

### In the vault

**Vault**:
An Obsidian vault paired with ReadMeliora; it receives Highlights and never sends anything back.
_Avoid_: Obsidian account, workspace

**Highlight Note**:
The note in a Vault for one Item (or one Page Highlight's page) that holds its Highlights.
_Avoid_: Article note, export file

**Library Note**:
The note in a Vault for one Item that holds its details and text.
_Avoid_: Full text note, article file

**Managed Section**:
The part of a Highlight Note or Library Note between the ReadMeliora markers, which the plugin rewrites; everything outside it belongs to the user.
_Avoid_: Generated block, sync region

### In the graph

**Graph**:
A Logseq graph paired with ReadMeliora; like a Vault, it receives Highlights and never sends anything back.
_Avoid_: Logseq vault, database

**Highlight Page**:
The page in a Graph for one Item (or one Page Highlight's page) that holds its Highlights.
_Avoid_: Article page, export page

**Library Page**:
The page in a Graph for one Item that holds its details and text.
_Avoid_: Full text page

**Highlight Block**:
The block on a Highlight Page that holds one Highlight, found by its `readmeliora-highlight` property.
_Avoid_: Bullet, entry

## Authorship

This project is written and maintained by David Moffatt, and is presented as David Moffatt's work alone. Nothing in the repository or its history credits any other author, tool or generator: no co-author or sign-off trailers, session links or "generated with" lines in commits, pull requests or releases, and no such notes in code comments, docs, the manifest or release notes. Commits are authored as David Moffatt <172132296+DavidMoffatt-web@users.noreply.github.com> (GitHub's private address, so the repository can be public).
