# Plan: Obsidian plugin (Highlights into a Vault)

Agreed 2026-10-16. Terms follow `CONTEXT.md`. Server changes live in the ReadMeliora repo, whose `docs/adr/0001-obsidian-vaults-are-read-only-devices.md` records the pairing decision.

## Where it lives

- Plugin: this repo (private until the community directory submission, which needs a public repo with `manifest.json` at the root and releases carrying `main.js` and `manifest.json`).
- Server changes: the ReadMeliora repo.
- Release: beta through BRAT from the GitHub repo first, then submit to the community directory once stable.
- Runs on desktop and mobile (`isDesktopOnly: false`): Obsidian's `requestUrl` and vault APIs only, no Node modules.

## Pairing

- A Vault is a Paired Device with its own kind. It pairs with a Pairing Code from Settings › Devices, shows a name and last-seen time, and can be renamed or revoked there. Supernote-only settings are hidden for Vaults.
- A Vault's Device Key is read-only: Item details and Highlights.
- Revoked or disconnected: notes stay, syncing stops, the plugin shows "disconnected" and offers to pair again. Pairing again adopts existing notes by their id.

## Sync

- One-way, ReadMeliora → Vault.
- Runs on startup, every 30 minutes (configurable 5 minutes to 5 hours, or off), and on a "Sync now" command.
- Covers every Item with at least one Highlight, plus Page Highlights (one note per page address). A Label filter comes later.
- Server: a "changes since cursor" endpoint returning changed Items with their full Highlight lists, plus deleted Highlight ids from a new Highlight Tombstones table (Highlights are hard-deleted today).

## Highlight Notes

- One per Item, in a configurable folder (default `ReadMeliora/`), named from the title.
- Found by a ReadMeliora id in front matter, so users can rename or move them. A title change in ReadMeliora updates the `title` property only; the file name and the user's links stay.
- Front matter: title, source URL, site, saved date, `labels` list, ReadMeliora link. Highlight tags are plain text, not Obsidian `#tags`.
- The plugin rewrites only the Managed Section between `%% readmeliora:start %%` and `%% readmeliora:end %%`.
- Highlights in reading order (PDF page, text position; creation time as fallback), each as a callout coloured by Highlight colour, with the note beneath and an "Open in ReadMeliora" link (`/app/<status>/<id>?highlight=<hid>`).
- Fixed format in v1; no user templates.
- Screenshot Highlights: images downloaded to the Vault's attachments folder and embedded.

## Deletions

- Highlight deleted in ReadMeliora: a plugin setting. Default removes it from the Managed Section; "keep" moves it once below the markers into the user's text.
- Item deleted in ReadMeliora (its Highlights survive): the note stays and is marked as no longer in ReadMeliora.

## Later

- Label filter for which Items sync.
- User templates, if people ask for them.
