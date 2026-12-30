# The online editor as an app that works offline

The published site (`tools/site.ts`, GitHub Pages) can be installed, and after one visit it opens without a network. This is only for the published site: `bun run dev` and the Home Assistant panel have no service worker.

| File | What it does |
| --- | --- |
| `tools/site.ts` | writes `manifest.webmanifest`, `icons/`, `sw.js` with the list of files, and adds `pwa.js` to the page. Also `view.html`, `view.js` and `api/share-page` (below) |
| `src/app/sw.ts`, `sw-logic.ts` | the service worker, and its rules |
| `src/app/pwa.ts`, `site-app.ts` | in the page: offers a new version, says what is missing offline |
| `src/app/sw-remove.ts` | the way out (below) |

## What is kept

| | When | Size |
| --- | --- | --- |
| The editor, `view.html`, the shared page's code, `build-worker.js`, styles, the examples without their READMEs, the models they use and each furniture type's usual model | first visit | 9.34 MB (3.3 MB over the line); the page is kept without its indentation |
| Other library models, furniture pictures, the PDF reader, the examples' READMEs | when first used | at most 20 MB (`LATER_LIMIT`); the files kept longest go first |

On a first visit the service worker waits until the house is on the screen (or the start page, or a message that the house cannot be shown), at most 20 s after the page has loaded, and then for a quiet moment (`shown()` in `src/app/site-app.ts`). So nothing kept for later competes with the house for the line (#788). Offline use begins when the worker has finished: about 4 s after the house on a slow line (1.6 Mbit/s) and 1 s on a normal one (20 Mbit/s). That is 0.5 to 1 s later than when both were fetched at once, though the house is there earlier. A visitor who leaves before that has no offline use yet. A browser that already has the service worker registers at once, so updates are found as early as ever. The Live view's code is a file of its own: it is fetched when a Live view is opened, and it is among the files kept on the first visit. So are the Swedish texts (#910), in either language: an English visitor has them only after the house is on the screen.

`sw.js` lists every file with its hash, and only a file with that hash is kept or handed out. Requests that are not in the list are left to the browser: houses, anything a person opens, the project page, other sites. Nothing but GET requests to the site's own folder is touched. Paths under `api/` that the site does not have are answered with "not found" at once, as the site itself would.

## On a phone's home screen (#991)

Opened from the home screen the app has the whole screen. `index.html` asks for it (`viewport-fit=cover`) and `src/app/safe-area.css` keeps what is tapped and read clear of the notch, the rounded corners and the home indicator. A new fixed panel or full-screen dialog gets a row there. There is deliberately no `apple-mobile-web-app-status-bar-style: black-translucent`: with it, home screen apps on iOS have repeatedly been left with a dead band at the bottom (WebKit bugs 254868, 301994). The status bar stays the system's, and `theme.ts` gives its `theme-color` the chosen theme. `bun run test:safe-area` checks this with Chrome's emulated insets, which is not an iPhone.

## Shared views (#645)

The site publishes the shared page's code as `api/share-page`, so File > Share a view makes the file in the browser, also offline. `view.html#view=<address>` opens a view that lies somewhere else; without an address it takes a link or a file from the device. It is a page of its own, not `?view=` on the editor, so that none of the editor's code (and nothing that reads its storage) runs for an untrusted file, and it has its own strict `Content-Security-Policy`. The address is after `#`, so it is not sent to the site's host. See the agent guide for the checks.

`api/share-page` is gzip, and `src/share/packed.ts` unpacks it when a view is made or opened (#989): the browser keeps files as they are, so this one takes 0.32 MB instead of 1.08. A file that does not unpack is refused with a message. If the format ever changes, change the name too: a tab from an older version then gets "not found" and asks for a reload, instead of saving a broken page.

## Updates

The version is a hash of all the files, so a deploy that changes nothing is no new version. A browser that finds a new `sw.js` downloads that version beside the running one, and it waits. The page says "A new version is ready" with Reload.

- Reload first makes sure that unsaved edits are stored as a draft. If they cannot be stored, it does not reload.
- With the editor open in another tab it asks for that tab to be closed, because all tabs change version together.
- Without an answer, the new version is used the next time the editor is started with no other tab open.
- A page never gets files of another version. A library file that a deploy has changed is refused until the page is reloaded.
- Drafts are in IndexedDB, which the service worker never touches.

## Saving

Loading the page again keeps the house open, also offline: see "a reload keeps the house open" in [ui-menus.md](ui-menus.md).

Save works the same offline. In Chrome and Edge it writes to the folder or file the house was opened from, and the line beside the house's name says which. The browser may ask for permission again after it was closed: Restore on an unsaved draft asks on that click, and if the answer is no, the house is shown as "Not connected to its file" until you reconnect it. In other browsers Save keeps the house in the browser ("Only in this browser"); a folder opened there is only read.

Old files are cleared when the new version takes over: only caches named `home-studio:<path>:`, since other sites share the address.

## The way out

If the service worker misbehaves:

1. Set `OFFLINE = false` in `tools/site.ts`, and publish as usual.
2. `sw.js` is then a worker that takes over at once, clears this app's caches and removes itself. Browsers look for a new `sw.js` at every visit without asking the old one or the page.
3. A visitor's first load may still be the old version; the one after it comes from the network. An open page is not reloaded, it offers Reload.

Keep publishing it that way for as long as visitors may have the old one (months). **Never delete `sw.js` from the site, and do not go back to a commit from before it:** when it is not found, browsers keep the one they have.

One visitor can clear it by deleting the site's data in the browser, but that also deletes the drafts and the houses kept there.

## Checks

`bun test test/offline-site.test.ts` covers the files and the rules. `bun run test:offline` serves the site from a folder, turns the server off, and goes through examples, updates and removal at desktop and phone width. Chrome reports a test's window as private (`in-incognito`), the only installability complaint the test allows.

Safari cannot be tested here. By hand on an iPhone or iPad: open the site once, Share > Add to Home Screen, open it from there **once while online** (the home screen app may not share Safari's storage), turn on flight mode, start it again, open an example, change it and save. The app should reach all four edges, upright and sideways, light and dark, with no button under the notch or the home indicator. After a deploy, start it and check the note and that a draft is still offered. Safari may delete a site's stored files, drafts and houses kept in the browser included, after seven days without a visit when it is not on the home screen.
