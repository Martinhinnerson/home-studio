# Saving a house, and keeping the computer and Home Assistant in step

A review with proposals, 2026-12-27. The owner approved it. Built since: S1 to S5 (where the house lives, and Restore
and Save going there), S9 (archives), S6 and S7, saving through the local server ([what it may write](#what-the-local-server-may-write)),
S8, [saving automatically](#saving-automatically-as-built),
and H1 to H6, the computer and Home Assistant in step ([how it works now](ha-connection.md#keep-a-house-in-step)).
The rest of the page describes the editor as it was reviewed.
Everything was checked with made-up houses and the test stand-in for Home Assistant.

## The first page

### Why Save did not update the file you opened

Save writes to a file only while the browser still holds permission for that file. The editor loses that link in
three situations, and in each of them it looks as if the house was saved.

1. **Most likely: a restored draft.** You open a house folder and edit. The page is reloaded, or the browser is
   restarted. The start page lists the work under *Unsaved drafts*. You press **Restore**. Chrome has withdrawn the
   folder permission by then, and for a plain folder the editor does not ask for it again. It opens the draft
   **without its file**. The title still says `cottage/house.yaml`. The next Save opens the browser's own *Save as*
   window, which starts in the folder used last (often Downloads). The house is written there. The message is
   "Saved house.yaml". The file in the folder is never touched, and History stays empty because the house now counts
   as a single file. Reproduced in Chrome (run 03 below; also for a single file, run 07, and for a project folder when
   the permission is refused, run 04).
2. **A house from the dev server's own list** (`bun run dev <folder>`, `HOME_STUDIO_HOUSES`, a `?example=` address).
   The server only reads those folders. Save opens *Save as* in the same way. The title says "example: name".
   Reproduced (run 08). **Fixed by S6** for the folders named at start.
3. **A browser that cannot write files** (Safari, Firefox, most phones). Save keeps the house in the browser. It says
   so, but the folder is never updated. The dialog shown before the folder is picked says "Save downloads the house
   file", which is no longer true. Reproduced with the pickers removed (runs 20 to 22).

The good news: opening a folder and saving in the same session works, and so does *Open recent* after a restart
(runs 01, 02, 05). History is written to the folder in those cases.

**One question settles which it was:** *Just before it happened, had the page been reloaded or the browser restarted,
and did you continue with "Restore" on an unsaved draft?* If yes, it was cause 1. If no, look at the address: with
`?example=` in it, it was cause 2.

### What I propose for saving

**One house, one place it lives, always shown, and Save always goes there.**

- The top bar says where the house lives and whether it is saved: "Saved to house.yaml in Summer cottage · 14:32",
  "Changes not saved yet", "Not connected to its file", "Only in this browser". On a phone it is a line under the bar.
- A draft remembers its file. Restore asks the browser for the folder again, on that click. If the browser says no,
  a card says so with **Reconnect**. Save never opens *Save as* by itself for a house that has a home.
- With `bun run dev <folder>`, the local server writes the house. No browser permission, every browser works, and a
  reload changes nothing. Only folders you named when starting it, only from this computer.
- Saving stays safe: the file is compared before it is replaced, written whole or not at all, a version is kept in
  History first, comments and ids are kept.
- Later, as a choice: save automatically, with History as the safety net.

### What I propose for Home Assistant

**A Home Assistant part in the desktop editor.** One line shows three things: this computer, the draft in Home
Assistant, and what the household sees (published). It says which is newest: "in step", "the computer is newer",
"Home Assistant is newer", "both changed". Three actions: **Send to the draft**, **Fetch**, **Publish**. Each shows
a readable list of what will change before anything happens. When both changed, the two are combined thing by thing,
with the same merge the editor already uses for files changed on disk. Publishing stays a separate step with its own
confirmation, because it changes what the household sees. Sending the draft automatically after Save can come later
as an opt-in. Publishing is never automatic.

### Decisions for the owner

| # | Decision | My recommendation |
|---|---|---|
| 1 | Fix the restored draft so it reconnects to its file, and stop Save from opening *Save as* on its own? | Yes, first. It is the likely cause and a small change. |
| 2 | May `bun run dev <folder>` write the house files it was started with? | Yes. Only folders named on the command line, only this computer, with the checks listed in Part 2. |
| 3 | Automatic saving to the file: never, opt-in, or on by default? | Opt-in, after 1 and 2. History keeps a version before each save. |
| 4 | Which way for Home Assistant: a part in the desktop editor (a), send after Save (b), Home Assistant as the home (c), a watcher (d)? | (a) now. (b) later as an opt-in for the draft only. Not (c) or (d). |
| 5 | Should pictures, models and other files the house names be kept in Home Assistant too? | Yes, the files the house refers to. Designs (alternatives), history and private records stay on the computer. This needs a change in the integration. |
| 6 | Export: keep leaving the position out by default? | Yes, but offer two clear choices: "For someone else" (position left out) and "For myself" (everything), and remember the choice per house. |

Pictures of the proposed states (mock-ups over the real editor, session scratchpad, folder `save-review/`):
`01-saved-1280.png`, `02-unsaved-1280.png`, `03-browser-only-1280.png`, `04-reconnect-1280.png`, `04-reconnect-390.png`,
`05-ha-computer-newer-1280.png`, `05-ha-computer-newer-390.png`, `06-ha-both-changed-1280.png`, `07-ha-in-step-1280.png`,
`08-difference-before-sending-1280.png`, `08-difference-before-sending-390.png`, `09-ha-both-changed-dark-sv-1280.png`,
`10-reconnect-dark-sv-390.png`.

---

## Part 1. What Save does today

### How it was checked

- **Run** in headless Chrome through `test/browser/guard.ts`, with the editor's test house and throwaway scripts
  (`repro.ts`, `repro.log` in the scratchpad). Chrome's file windows cannot be shown headless. The script puts
  stand-ins in their place that hand out real file handles from the browser's private file system. Permission is a
  switch: granted, or "ask" with the answer yes or no. The *Save as* stand-in always lands in a folder named
  Downloads. A browser without file access was imitated by removing the three pickers, as the existing tests do.
- **Read, not run:** Safari, Firefox, real permission windows, an installed app, a phone, the panel inside Home
  Assistant, archives, drag and drop.
- **Official documentation:** Chrome's note on persistent permissions for the File System Access API (permission
  lasts until the last tab of the site is closed; a tab left in the background can lose it; from Chrome 122 a stored
  handle can be allowed "on every visit", and an installed app keeps it). MDN on `showSaveFilePicker` (`startIn`, `id`,
  needs a click).

The code is the same on the dev server and on the online site. The differences are named in the table.

### The table

"Chrome" means Chrome or Edge on a computer. "No file access" means Safari, Firefox and phones, where the editor
finds no `showSaveFilePicker`. The editor decides by what the browser offers, not by its name.

| Opened how | Chrome: what Save writes | What the person is told | Does the opened file change? | No file access |
|---|---|---|---|---|
| **File ▸ Open folder** | `house.yaml` in the folder. From the second save, a version in `house.history/` (run 01) | "Saved house.yaml". Title: `folder/house.yaml` | **Yes** | The folder is only read. Save keeps the house in the browser: "Saved … in this browser". The folder never changes (run 20). The dialog before picking wrongly says "Save downloads the house file" |
| **Project folder** (`project.yaml`, also `Name.hstudio/`) | The project's house file; versions in `history/` | "Saved house.yaml". Title: the project's name | **Yes** | As above |
| **File ▸ Open file** | That file. Write permission is asked at the first Save (run 06) | "Saved house.yaml" | **Yes**. Versions are kept in this browser (#896) | Kept in the browser (run 21) |
| **Open recent**, same session | As the folder or file | As above | **Yes** | No list |
| **Open recent after a restart** | Permission is asked on the click. Then as a folder (run 05) | The browser's permission window. Refused: "The browser was not given access to it" with *Allow access* (run 05b) | **Yes** when allowed | No list |
| **Restore a draft from the start page, same session** | The file it came from (run 02) | "Saved house.yaml" | **Yes** | The house kept in the browser |
| **Restore a draft after a restart, plain folder or single file** | **A new file chosen in *Save as*** (runs 03, 07) | Title still `folder/house.yaml`. Then "Saved house.yaml" | **No. Silent.** History empty | not applicable |
| **Restore a draft after a restart, project folder** | Permission is asked on Restore. Allowed: the project's file. Refused: as the row above (run 04) | Refused: nothing is said | Allowed: yes. Refused: **no, silent** | not applicable |
| **Open, then the offered draft** ("Unsaved changes found") | The opened file (run 05) | "Saved house.yaml" | **Yes** | Kept house |
| **Dev server's list, `?example=` or a folder named at start** (before S6; a folder named at start is now written by the server) | A new file chosen in *Save as* (run 08) | Title "example: name". "Saved house.yaml" | **No**. The server only reads | Kept in the browser (run 22) |
| **Example on the online site** | A new file chosen in *Save as* | As above | There is no file of yours | Kept in the browser |
| **New house, a scan, a Live Home 3D project** | A new file chosen in *Save as* (run 11) | "Saved house.yaml" | Becomes its file from then on | Kept in the browser |
| **Archive `.hstudio`** (read, not run) | A new `.yaml` chosen in *Save as*. Only the house file. A dialog then offers to copy the pictures and models if you choose the same folder again | "Saved … Its plan images and models are separate files" | **The archive never changes** | Kept in the browser, with its files |
| **A house kept in the browser** | That kept house | "Saved … in this browser". First time: a dialog explains, with *Download a copy* | It has no file | The same |
| **Drag and drop** (#807) | A house file, archive or folder dropped on the page opens as from the File menu. A dropped folder may only be read until the first Save, which asks for the whole folder | As for Open file and Open folder | **Yes** | Read only, kept in the browser. An archive is a copy everywhere |
| **After the page or browser was restarted** | Nothing opens by itself. The start page lists *Unsaved drafts*, *Open recent* and *Kept in this browser* | | | |
| **Home Assistant panel** (read, not run) | The draft in Home Assistant, with the revision it was read at. Never a file, never a download | "Saved". A stale tab is refused and says so. Not connected: says so | The draft, yes, with the pictures and models the house refers to (since H6; an older integration keeps only the text and says so) | The same, in every browser |

Other places it runs:

- **Installed app (Chrome).** Same code. Chrome keeps folder permission for an installed app, so cause 1 is rarer
  there. The app has no file association: double-clicking a house file does not open it.
- **Another address.** Drafts, the recent list and kept houses belong to the address. `localhost:5173`,
  `127.0.0.1:5173`, another port and the online site each have their own.
- **Phone.** No file access, so houses are kept in the browser. The line that says where the house is, is hidden on
  screens up to 820 px, and the Save button shows only when there are changes.

### Silent or misleading cases

| # | Case | Seen in |
|---|---|---|
| A | A restored draft has lost its file but keeps the folder's name in the title. Save opens *Save as*. | runs 03, 04, 07 |
| B | A house from the dev server's list cannot be saved back. Nothing says so until *Save as* opens. | run 08 |
| C | "Saved house.yaml" is the same message for the opened file, a new file elsewhere and a copy. It never names the folder. | all runs |
| D | The folder dialog in Safari and Firefox says "Save downloads the house file". Save keeps the house in the browser. | run 20 |
| E | Permission lapses while working and is refused: only "no permission to write the file", in English in every language, with no next step. The edits stay as a draft. | runs 06, 10 |
| F | *Save as* to another folder cuts the house loose from its folder. History stops. Only the History dialog says why. | read |
| G | **Fixed by S9.** Saving a house opened from an archive writes only `house.yaml`. The dialog about its pictures comes after. | read |
| H | **Fixed by S9.** Export leaves the position and the neighbours file out. The dialog says so and offers "Include the position", and the message afterwards says "position left out". Nothing says so when that archive is opened again, so putting it back into the folder loses the place on the map. | read |
| I | *Save as* starts in the folder the browser used last, not in the house's folder. | read (`startIn` is not set) |

What works and should be kept: the check before overwriting (two tabs on one folder gave "This house changed on disk"
with Reload, Combine and Overwrite, run 09), the watch for outside edits every few seconds, drafts in the browser,
versions before a save, comments kept (every run), and the question before leaving with unsaved changes.

---

## Part 2. Saving as it should be

### The model

A house lives in exactly one place. There are four kinds of place:

| Place | When | How it is said |
|---|---|---|
| A folder on this computer | Chrome or Edge with a folder open; any browser through the local server | "Saved to house.yaml in Summer cottage" |
| A single file | Opened as a file | "Saved to house.yaml" and, once, "Open the folder to get History and pictures saved with it" |
| This browser | Safari, Firefox, phones, without the local server | "Only in this browser" with *Download a copy* |
| Home Assistant | In the panel | "Saved as the draft in Home Assistant" |

The states, in the same spot beside the house's name:

| State | Words | Save does |
|---|---|---|
| Saved | "Saved to house.yaml in Summer cottage · 14:32" | nothing to do |
| Changed | "Changes not saved yet · house.yaml in Summer cottage" | writes there |
| Not connected | "Not connected to its file" and a card: "This house lives in house.yaml in Summer cottage. The browser needs your OK before Home Studio can save there again." **Reconnect to Summer cottage** / **Save somewhere else…** | asks to reconnect first |
| No home yet | "Not saved anywhere yet" (new house, example, archive) | asks once where it will live |
| Copy | "Downloaded a copy" is a message, never a state. A copy is not the house's home | |

Rules:

1. Save writes to the home or says why it cannot. It never picks another place by itself.
2. The message names the place: "Saved to house.yaml in Summer cottage".
3. *Save as* moves the home and says so: "This house now lives in …".
4. Edits are always kept as a draft in the browser, as today. The words for that are "kept as a draft in this
   browser", never "saved".

### The parts

**Reconnect (the fix for cause 1).** The draft stores which recent entry it came from. Restore runs on a click, so
it can ask the browser for the folder or file right then, for plain folders and single files too (today only project
folders are asked). Then:

- Allowed, and the file is as the draft left it: the draft opens on its file. Save writes there.
- Allowed, but the file changed meanwhile (an agent, another program): the existing "changed by something else" card
  offers to combine.
- Refused, or the file is gone: the draft opens as "Not connected", with the card. The title does not show the
  folder as if it were connected.

**Ask for write access when opening.** A folder is already opened for writing. A single file is asked at the first
Save, on that click, which works. I would not add a second window at open. Instead: recommend the folder, and give
*Save as* a starting folder (`startIn` the house's folder, `id` so the browser remembers it).

**Save through the local server.** For houses the dev server was started with (`bun run dev <folder>`,
`HOME_STUDIO_HOUSES`). The page sends the house text and the fingerprint of the text it last read. The server writes
it with the same locked, atomic write the command line uses (`commitHouse`), after keeping a version. If the file
on disk is not the one the page read, the server refuses and sends the file's text, and the page shows the existing
"changed on disk" dialog with Combine. The simplest build is a small stand-in for a file handle, as the Home
Assistant panel has, so the editor's save path and its conflict check stay as they are.

Security, each a hard rule:

- Only houses in the server's own list, chosen by name. No request carries a path.
- Bundled and sibling examples stay read-only. Only folders named when starting the server can be written.
- Only when the server listens on this computer only (`127.0.0.1`), as the version and furniture routes already
  require.
- The same checks as those routes (`refuse` and `checkHost`): the caller's address is this computer, the Host is
  ours, the Origin is this server, the request is same-origin. JSON only, so another site cannot send it without a
  preflight that is never answered.
- A random token made at each start, given only to the page the server serves, and required on every write.
- A size limit. The text must read as a house. A house with designs shown on it is refused, as today.
- Private files, hidden files and credentials are never read or written. Other files go only into the project's
  own folders, checked with the existing path rules.
- Written whole or not at all, never over a file that changed, a version first, the lock respected.

Built (S6, S7): see [What the local server may write](#what-the-local-server-may-write).

This also gives agents and the editor one file to meet at. An agent's `edit --write` and the editor's save use the
same lock, and the editor already notices outside changes on served houses.

**Autosave.** Opt-in per browser, off at first. When on: a few seconds after the last edit the house is saved to its
home, but only when it is connected, reads as a valid house, nothing is being dragged or typed, and the file has not
changed underneath. If it has, autosave stops and the card asks. History keeps a version before the first save and
then at most every ten minutes, as today. Undo still works. A house in "this browser" is the same. In Home Assistant
autosave would save the draft, never publish. Built: [how it works](#saving-automatically-as-built).

**Archives.** An archive is a parcel, not a home. Opening one says "Opened from Summer cottage.hstudio. Choose where
this house will live" with *Save as project folder…* (Chrome) or *Keep in this browser*. Save never rewrites the
archive. Export gets two plain choices: "For someone else" (leaves out the position, the neighbours file, links to
other folders, private files) and "For myself" (everything but credentials), remembered per house, with the list of
what is left out shown before and after. Opening an archive whose position was left out says so.
Built (#819): `io/archive-share.ts` decides what stays out, for the editor and for `pack --for someone-else|myself`;
`archive-home.ts` asks; `archive-origin.ts` and `save-project.ts` take the archive's private files, History and heights
file along to the chosen place. A dismissed question leaves a draft that holds the archive's files. Where this browser is
the only place there is, Save keeps the house there without a question. For someone else, free text (names, notes not
marked private) and what is printed on a picture or in a PDF still go along, and the dialog says so.

**Browsers that cannot write files.** With the local server they save to the folder like any other. Without it the
home is the browser. That is said plainly, with *Download a copy* beside it and the existing warning that clearing
the browser's data removes it.

**Unsaved changes, conflicts, outside edits.** Kept as today, and used for the server path too:

- Leaving with changes asks. The draft is written when the page is hidden or closed.
- Save compares the file with what was last read. Different: Reload, Combine, Save a copy, Overwrite. Overwrite keeps
  the replaced text as a version.
- The file is looked at every few seconds. Without edits of your own, the new text is taken in as one undo step.
  With edits, a card offers to combine thing by thing.
- Two tabs: the second save meets the same check.

### What the local server may write

Built in S6 (#804) and S7 (#805): `src/app/house-save-api.ts` (the server) and `src/app/server-house.ts` (the page).

`bun run dev ~/houses/cabin` (or `HOME_STUDIO_HOUSES`) lists that house with "(Save writes here)" in the terminal. Open it
and Save writes `house.yaml` in that folder, in every browser, with no question from the browser, and still after a
reload. Several folders can be named. Everything else in the list is only read.

It writes these and nothing else, inside the folder that was named:

| What | When |
|---|---|
| `house.yaml` | Save |
| `house.history/` (`history/` in a project folder) | before a save: the text that is about to be replaced, at most one every ten minutes, and always when **Overwrite** replaces a change the page had not taken in |
| `references/`, `models/`, `palettes/`, `views/`, `textures/` (under `assets/` in a project folder) | a picture, PDF or model added in the editor. Only a new file: never over another |

How that is kept so. `test/house-save-api.test.ts` has a refusal for each line:

- **Which houses.** Chosen by their name in the server's list. A request cannot name a place on the disk. The bundled
  examples and those of ha-home-studio are never written, also when one is named on the command line. Without a named
  folder nothing is written. If another folder takes the same name, also after a restart, the save is refused.
- **Who.** Only when the server listens on this computer only (not with `HOME_STUDIO_HOST` set to more) and in
  development. The caller's address, the Host, the Origin and same-origin are checked as on the version routes. JSON only.
- **The token.** Random, made at each start, handed to the editor's page on a same-origin request and needed for every
  write. It is not in the page, in an address or in the list of features. Files of a house folder that are opened by their
  address run in a sandbox, so a web page lying in a house folder cannot ask for it.
- **What.** A house of at most 2 MB that reads as a whole house, with no mistake that the file did not have already, and
  no designs shown on it. Pictures and models of at most 64 MB, PNG, JPEG, WebP, PDF or GLB by their content, with plain
  names. Private, hidden and credential files cannot be named.
- **Links.** A house file, history folder or picture folder that is a link out of the folder is refused.
- **How.** The version first; without it nothing is written. Then the command line's locked, atomic write
  (`commitHouse`). A file that is not what the page last read is refused, and the page asks: Reload, Combine or Overwrite.
- **Answers** never hold a path of this computer. The terminal may.

When the server was started again while a page was open, the first Save says so and writes nothing. Press Save once more:
the page asks the new server for the same folder and saves. When the server is not running, Save says that too. The edits
stay in the page and as a draft in the browser. Restoring that draft finds the house on the server again.

Not through the server: the neighbouring buildings' file (as before, it needs the folder opened in Chrome or Edge), and
marking an alternative as chosen after it was saved into the house.

### Other ways considered

| Way | Why not first |
|---|---|
| Ask for write access to a single file at open | A second window every time. A folder is better in every way |
| Keep everything in the browser and export | Hides where the house is. Agents and the command line cannot reach it |
| A desktop app shell | A new thing to build and ship. The local server gives the same result with what exists |
| Autosave on by default now | Not before the place is always shown and reconnect works. Otherwise it saves to the wrong place faster |

---

## Part 3. The computer and Home Assistant in step

### Today

There are three copies: the house on the computer, the **draft** in Home Assistant (what its Home Studio panel
opens), and the **published** version (what the dashboards show).

| Step | Command | What it does |
|---|---|---|
| Look | `home-studio ha draft <house> status` | in sync, local changed, HA changed, both changed, never synced; and whether HA holds a draft, only a published house, or nothing |
| Send | `ha draft <house> push` | saves the house as HA's draft over the last revision sent. Refused when HA's draft changed. `--force` replaces it |
| List as operations | `ha draft <house> changes` | what changed in HA's draft since the last sync, as a batch for `edit`, checked by replaying it. Reads only |
| Fetch | `ha draft <house> pull` | writes HA's draft into the house (a version is kept first). Refused when the local house changed. `--force` replaces it |
| Publish | `publish <house> plan --target ha`, then `apply --approve <hash>` | builds the model here and uploads it. Refused without the exact hash of the plan that was read |
| In the panel | Save, Publish, Versions | the same draft and the same publish, with the editor that was copied into the integration |

The last sync is kept beside the house (`private/ha-draft.json`): the address, the revision and a fingerprint of the
text. The token stays in the editor's settings on the computer and is only sent to that address.

### Gaps and risks

Checked in the code and with small probes. Items marked (use) came from real use.

1. **Only the command line.** The desktop editor shows nothing about the draft or what is published.
2. **Two commands, three copies, no single line.** `ha draft status` compares computer and draft. `publish status`
   lists versions. Nothing says "the draft is newer than what is published". It is easy to send and forget to
   publish, or to publish from the folder while the draft holds an edit made in the panel. Publishing only warns:
   "Home Assistant holds a different draft". (use)
3. **Both changed means one side is thrown away.** Only `--force` either way. The sync file keeps a fingerprint, not
   the text, so the two cannot be combined. A probe showed the editor's existing merge combines two such texts when
   it is given the text both started from, and reports the same thing changed on both sides as a conflict.
4. **The difference list is not readable and not always true.** It prints keys such as `g/furniture/#0`. Things are
   matched by key, id, uid, a unique name, then place in the list, each side on its own. A thing that only gained
   an id is listed as one removed and one added. Probe: two things that gained an id and one that moved gave
   "3 added, 3 removed, 0 changed". (use)
5. **Files beside the house.** (Closed by H6.) Only the house and the neighbours file travel with the draft. Publishing takes six
   fixed files. Pictures, models and a heights file must be carried by hand, and the panel cannot show them. (use)
6. **A house made by replaying edit batches.** (Closed by H8: `ha draft <house> changes`.) An edit made in the panel is lost at the next replay unless someone
   turns it into a batch by hand. Nothing lists "what changed in Home Assistant since I last sent" as operations. (use)
7. **Publishing removes the oldest version without saying so first.** The integration keeps the active, the previous
   and the three newest. The plan does not name what will go. It is said afterwards ("pruned …"). (use)
8. **Which editor built it.** The published files carry a build id and time, not the editor's version. The editor
   inside Home Assistant is a copy made at some commit, so it can build differently. Nothing shows either. (use)
9. **Another Home Assistant.** (Closed by H10.) The sync file keeps the address. Another address counts as "never synced", which is
   right, but the same instance under two addresses is not recognised.
10. **Offline.** Every command fails with "cannot reach". Nothing is queued, which is good. Nothing reminds you later.

### Four ways compared

| | (a) A Home Assistant part in the desktop editor | (b) Send automatically after Save | (c) Home Assistant is the home, the computer follows | (d) A watcher or a Git-like history |
|---|---|---|---|---|
| Daily | Work and save as usual. A small mark says "Home Assistant: older". Open it, read the list, **Send**. **Publish** when the household should see it | Save, and the draft follows. Publish by hand | Open the house from Home Assistant on the computer. Save goes there. A copy is kept locally | A background program sends each change. Or `commit`, `push`, `pull` by hand |
| Both changed | Combine thing by thing with the existing merge. Things changed on both sides: choose mine or theirs | Sending stops and (a)'s dialog is needed anyway | Cannot happen while connected. Offline edits come back as "both changed" | Merge on pull. Git merges lines, not things, so YAML conflicts are hard to read |
| Offline | The mark says "not reachable". Work goes on. Nothing is queued | The send fails quietly or nags. Must fall back to (a) | The house cannot be opened without the copy, and the copy then drifts | The watcher retries. Git works offline |
| Wrong instance | The name and address are shown in every dialog. A changed instance asks first | An automatic send to the wrong one is the worst case. Needs the instance pinned | One instance is the home by definition | Pinned in a remote |
| Tokens | Stay in the local server, as today | The same | A browser on the computer needs a session or token for HA | The watcher holds the token for as long as it runs |
| Neighbours file | Sent with the draft, as today. Shown under "Files that go along" | The same | Lives in HA | Must be added by hand. A place on the map does not belong in a shared repository |
| Alternatives | Stay on the computer. The dialog says "3 designs stay on this computer" | The same | Would need a store in HA | In the repository |
| Models and pictures | Sent when the integration can keep them (gap 5). Until then listed as "Home Assistant lacks these" | The same | Needs the store first | Large files in Git |
| Private records | Never sent. Publish takes only the public part, as today | The same | Would have to live in HA or stay behind | Must be kept out by hand |
| Versions and rollback | History on the computer before Fetch and Publish. HA's versions with *Use* to go back | The same | HA would need draft versions (it has none) | The history is the point of it |
| Effort | Middle. The status and the three actions exist as functions. The dialog and the server routes are new | Small on top of (a) | Large, and it reopens the decision that editing happens in Home Studio (#41) | Watcher: middle, plus a program to keep running. Git: small to wire, poor fit |
| Integration needs | Nothing to start. Later: a file store, the build's editor version, the list of versions a publish will remove | The same | Draft versions, a file store, access from outside the panel | Nothing |

### Recommendation

**(a), with the single status line first.** It fits one owner who works on the computer: the computer stays the
home, Home Assistant gets the house when you say so, and you see the three copies at a glance. It reuses what exists:
the draft status, push and pull, the plan and its hash, the merge, the readable difference words of History.

Then **(b) as an opt-in**: "Send the draft after each Save". It only ever sends when the draft in Home Assistant is
unchanged since the last send. Otherwise it stops and shows the mark. It never publishes.

Not (c): it makes work depend on Home Assistant being reachable, and Home Assistant has no versions of drafts and no
place for the house's files. Not (d): a watcher is one more program holding a token, and Git merges lines.

How (a) works:

- **Where.** In the desktop editor on the local server, which already holds the connection and the token. The online
  site cannot reach Home Assistant and says so. The panel inside Home Assistant keeps its own Save and Publish.
- **The line.** Computer · draft · published, each with its time, and a verdict: in step, the computer is newer, Home
  Assistant is newer, both changed, never sent. Published is compared with the draft by the draft revision that
  each published version already records.
- **Send to the draft.** Lists Changed, Added, Removed in words ("Kitchen: the wall to the hall moved 0.30 m") and
  the files that go along. Says "This changes the draft only". Refused by Home Assistant if the draft changed in
  the meantime, as today.
- **Fetch.** The same list the other way. A version is kept first. Written with the locked write.
- **Combine.** For "both changed". Needs the text both sides started from, so each Send and Fetch keeps it beside the
  sync file. The result is shown as a list, saved locally (a version first), then sent.
- **Publish.** Opens the plan in words: what the household will see change, entities Home Assistant lacks, which old
  version will be removed, which editor builds it. One confirm, tied to that plan as today. Publishing with a draft
  in Home Assistant that differs is offered only after Send or Combine.
- **Draft and published stay apart** in words and colour: "Send" never says "publish", and the Publish button is
  never the default.

---

## Plan in small steps

Sizes: S up to half a day for an agent, M about a day, L several days. "here" is home-studio, "ha" is
ha-home-studio.

### Saving

| # | Step | Size | Files | Risk | Acceptance check | Repo |
|---|---|---|---|---|---|---|
| S1 ✓ | Bug: the folder dialog in browsers without file access says "Save downloads the house file" | S | `src/app/folder-import.ts`, `lang/sv.ts` | none | The dialog says the house is kept in the browser. `test:project-home` passes | here |
| S2 ✓ | Bug: "no permission to write the file" is English only | S | `src/app/files.ts`, `lang/sv.ts` | none | Swedish editor shows it in Swedish | here |
| S3 ✓ | A restored draft reconnects to its file. Restore asks for the folder or file. Refused or gone: opened as "Not connected", and the title does not name the folder as if connected | M | `recovery-ui.ts`, `main.ts` (restoreDraft), `files.ts`, `recent.ts`, `test/browser/recent.ts` | low | Run 03 of this review writes to the folder and History has a version. Refused: a card, and Save does not open *Save as* by itself | here |
| S4 ✓ | The place and the state beside the house's name, on a phone too. Save messages name the place | M | `main.ts` (status), `index.html`, `style.css`, `lang/sv.ts`, a new small module for the words | low | Each state in the table of Part 2 shows its words at 1280 and 390 px, light and dark, both languages | here |
| S5 ✓ | Save on a house that lost its home asks first: Reconnect, Save somewhere else, Download a copy. *Save as* starts in the house's folder | S | `main.ts` (save), `files.ts` | low | No *Save as* window opens without that question. `startIn` is set | here |
| S6 ✓ | The local server writes the houses it was started with | L | new `src/app/house-save-api.ts`, a few lines in `server.ts`, a handle stand-in beside `files.ts`, tests | middle: a new write path | With the pickers removed, Save changes the file in the folder. Comments kept. A changed file gives the dialog. Another origin, another Host, a missing token, a path, an example: all refused. A crash mid-write leaves the old file | here |
| S7 ✓ | Pictures and models added in the editor are written through the server too | M | `house-save-api.ts`, `house-files.ts` | middle | An underlay image added in Firefox-like mode lands in the folder. A path outside it is refused | here |
| S8 done | Save automatically, opt-in | M | `editor.ts` (small), a new module, settings | middle | With it on, an edit reaches the file within a few seconds. Never during a drag, never over a changed file, never an unreadable house | here |
| S9 ✓ | Archives are parcels: "choose where this house will live". Export: "For someone else" or "For myself", remembered. Say what is left out, also when opening | M | `project-export.ts`, `main.ts`, `files.ts` (archiveSource) | low | Export for myself, open it, save as a folder: the place on the map is still there | here |
| S10 done | A house file or folder dropped on the editor opens, with its file as home in Chrome | S | `main.ts` (drop) | low | Dropping a folder gives a house that saves into it | here |

### Home Assistant

| # | Step | Size | Files | Risk | Acceptance check | Repo |
|---|---|---|---|---|---|---|
| H1 done | Bug: the difference list calls a thing that only gained an id "removed" and "added". Match by uid, then pair what is the same apart from its id | S to M | `src/core/alternatives.ts` (used by the merge too), `test/alternatives*.test.ts` | middle: the merge uses the same keys | The probe of this review gives "1 changed, 0 added, 0 removed". Merge tests pass | here |
| H2 done | The publish plan names the version that will be removed | S | `src/io/publish-flow.ts`, `core/publish-plan.ts`; the integration can report its rule | low | The plan text says "removes version …" before approval | here, small in ha |
| H3 done | One status: computer, draft, published, and which is newest. `home-studio ha status <house>` with `--json` | M | new `src/cli/ha-status.ts` on `ha-draft.ts` and `publish-target.ts` | low | Against the test stand-in: in step, computer newer, HA newer, both changed, draft newer than published | here |
| H4 done | Keep the text of the last send or fetch. `ha draft merge`: combine both sides thing by thing | M | `ha-draft.ts`, `app/disk-merge.ts` moved to where the command line can use it | middle | Both sides edited: different things combine, the same thing asks. Comments kept. A version first | here |
| H5 done | The Home Assistant part in the desktop editor: the mark, the dialog, Send, Fetch, Combine, Publish, each with its list in words | L | new routes beside `ha-api.ts`, a new dialog module, `versions-words.ts` for the words | middle | The states of pictures 05 to 08 against the test stand-in. Nothing is sent before a confirm. The token never reaches the page | here |
| H6 done here | Every file the house refers to travels with the draft and with Publish | M + M | `ha-draft.ts`, `publish-target.ts`; the integration needs a file store (admins only, 60 MB a file, 300 MB and 300 files in all, kept by SHA-256). An older integration: the house goes alone, and it is said | middle | A house with a plan picture and a heights file: after Send, the panel shows them. Status lists what Home Assistant lacks | here and ha |
| H7 done here | "Built by": the editor's version in what is published, and the version of the editor inside Home Assistant, both in the status | S + S | `build.ts` or the manifest, `publish-flow.ts`; the integration stores and returns it | low | Status says "published: built by …; the editor in Home Assistant is …" | here and ha |
| H8 done | "What changed in Home Assistant since I last sent", as an edit batch file | M | new command on H4's kept text and the ops | middle | An edit made in the panel comes out as a batch that, replayed on the old house, gives the panel's house | here |
| H9 done | Opt-in: send the draft after each Save | S | on H5 | low | Sends only when the draft is unchanged since the last send. Otherwise the mark. Never publishes | here |
| H10 done | Know the instance, not only its address | S | `ha-draft.ts`, sync file | low | The same instance under another address is recognised. Another instance asks first | here, small in ha |

Tasks: S1 #800, S2 #801, S3 #818, S4 #802, S5 #803, S6 #804, S7 #805, S8 #806, S9 #819, S10 #807, H1 #808, H2 #809,
H3 #810, H4 #811, H5 #812, H6 #813, H7 #814, H8 #815, H9 #816, H10 #817. Done: S1 to S5 (`home-words.ts`, `home-find.ts`,
`home-ui.ts`, `test/browser/save-home.ts`), S9 (`archive-share.ts`, `archive-home.ts`, `export-ui.ts`,
`test/browser/archive-home.ts`), S10 (`drop-open.ts`), S6 and S7 (`house-save-api.ts`, `server-house.ts`), S8 (`auto-save.ts`), and #821, a reload keeps the
house open (`tab-house.ts`); H1 to H7 on the computer (`core/ha-files.ts`, `cli/ha-files.ts`, `house-ha-api.ts`), H8 (`core/house-batch.ts`, `cli/ha-changes.ts`), and H10
(`core/ha-instance.ts`): the sync file keeps the id that the integration gives its Home Assistant. How it works:
docs/ha-connection.md, "Which Home Assistant".

H9 (`after-save.ts`, `/api/house-ha/after-save`): **Send to the draft after each Save**, a choice of each house in the Home Assistant dialog, off at
first. It waits for 25 seconds without a Save, so with Save automatically on it sends once for a run of saves. The server decides whether it may be sent, and sends
nothing that a person would be asked about. When it stops and what the mark says then: docs/ha-connection.md, "Keep a house in step".

H6 and H7 in the panel (`src/ha/panel-files.ts`): the editor inside Home Assistant reads the house's files from there, sends new ones
before the text that names them, and publishes with them. Publish there says which editor built the house, and Versions shows
it for each version and for the editor itself. How it works: docs/ha-connection.md, "Pictures, models and versions inside Home
Assistant's panel".

Order: S1, S2, S3, S5, S4, then S6 (it also carries H5). H1, H2, H3 can go at once. H4 before H5. H6 to H8 as the
integration allows.

## What you saved can be found again (#896)

Until #896 a save kept only the text it *replaced*, at most once in ten minutes. What was saved was in the house file and
nowhere else, so another program that wrote the whole file took it away. Now each Save by hand also keeps what it wrote:

| Where the house lives | Where the versions are |
|---|---|
| A folder opened in the browser, or a house the local server writes | `history/` in the folder, so also after a reload and in another browser |
| A single file, and the draft in Home Assistant's panel | This browser's storage, for that file only |
| A house kept in the browser | None: no other program can write it, and another tab is asked about |

The same content is stored once. Nothing is removed from a folder except by `snapshot prune`, which counts what a person
saved apart from the automatic versions. When the open file is changed by something else, what was saved or typed here is
kept before the file's version takes its place, and the card offers **Your version from 21:40**. One gap is left: text that
only *Save automatically* wrote, less than ten minutes after the last version, is not kept when the file is overwritten by
a program that is not `home-studio` while no editor has the house open.

## Saving automatically, as built

**Settings ▸ Save automatically** (also in Ctrl/⌘+K), off at first and remembered in this browser. When it is on, the
house is saved three seconds after the last edit, through the editor's own Save: the same check against the file, the
same locks, and the same History (a version before the first save, then at most one in ten minutes). It works for a
folder, a single file, a house the local server writes, a house kept in the browser, and the draft in Home Assistant's
panel. It never publishes. There is no message for each save: the words beside the house's name say it.

It waits while something is dragged, drawn or typed, while a dialog is open, while an alternative is shown and while a
publish in the panel is under way. Edits made during a save are saved next. The person's own Save waits for one that has
begun. Undo and redo go on across the saves, and what they change is saved as well.

What something else wrote in the file is never lost to a save. When a change from outside was taken in (by itself, or
combined) and a save would replace that text, by hand or by itself, the text is first kept in History, however new the
last version is, and once. Overwrite does the same. When that version cannot be written, nothing is saved automatically;
the person's own Save in a folder goes on and says so, and the local server refuses. A draft that was brought back counts
as well, because the page no longer knows where its starting text came from. A house kept in the
browser has no History: a change from outside that was undone is replaced only by the person's own Save. The draft in
Home Assistant's panel is never taken in while a house is open, so this does not arise there: a draft changed elsewhere
is asked about.

It never asks anything. Where Save would have to, it leaves the changes as they are and says why beside the name:

| When | What is said | What goes on |
|---|---|---|
| The house has no home, or is not connected to it | as before: "Not saved anywhere yet", "Not connected to its file" | It saves by itself after the first Save, or once the house is connected again |
| The browser has not allowed writing to the file yet | "Press Save once, then it saves by itself" | Save asks the browser, on that click |
| The file, the other tab's house or the draft was changed by something else | "Not saved: the file was changed by something else", with the card that asks (in Home Assistant, Save asks) | The other text is never replaced. It goes on after the choice; **Keep mine for now** leaves it to Save |
| A change from outside was undone, and there is no History to keep it in | "Press Save to replace the saved house" | After the person's own Save, or Redo |
| The house would not open again | "Not saved: the house has a mistake in it" | After the next edit that corrects it |
| The save failed (server away, file locked, disk full) | "Could not save automatically", with the reason | One new try after the next edit, never by itself |

A draft that was brought back, also by loading the page again, is saved after the next edit and not before, so looking at
an old draft changes no file. An archive has no home until one is chosen. In the panel, pictures and models that Home
Assistant lacks are sent before the text, as with Save. That can take a while, and the house can be edited meanwhile.

`src/app/auto-save.ts` (`AutoSave` decides when, `mountAutoSave` connects it), `test/auto-save.test.ts` with a clock of its
own, `keepFirst` (`versions-store.ts`) and `test/auto-save-outside.test.ts`, `test/browser/auto-save.ts`, and the panel in `test/browser/ha-panel-draft.ts`.

## What was not checked

- Safari, Firefox, a phone and an installed app were not run. Their rows come from the code and from documentation.
- Real permission windows were not shown. The stand-ins answer in their place.
- Whether Chrome keeps permission to write over a plain reload of the only tab could not be measured. In headless
  Chrome 159, with a real folder and file dropped on a page and their handles stored, permission to read was still
  granted after a reload; permission to write cannot be given there, since its question is never answered. The
  documentation says it lasts until the last tab of the site is closed, and that a tab in the background can lose it.
  Either way the editor works: kept, the house is simply open again; lapsed, one click on Reconnect (#821).
- The panel inside Home Assistant was read, not run. No Home Assistant was contacted.
