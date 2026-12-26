# The online editor as an app that works offline

The published site (`tools/site.ts`, GitHub Pages) can be installed, and after one visit it opens without a network. This is only for the published site: `bun run dev` and the Home Assistant panel have no service worker.

| File | What it does |
| --- | --- |
| `tools/site.ts` | writes `manifest.webmanifest`, `icons/`, `sw.js` with the list of files, and adds `pwa.js` to the page. Also `view.html`, `view.js` and `api/share-runtime` (below) |
| `src/app/sw.ts`, `sw-logic.ts` | the service worker, and its rules |
| `src/app/pwa.ts` | in the page: offers a new version, says what is missing offline |
| `src/app/sw-remove.ts` | the way out (below) |

## What is kept

| | When | Size |
| --- | --- | --- |
| The editor, `view.html`, the shared page's code, `build-worker.js`, styles, the three examples, the models they use and each furniture type's usual model | first visit | about 7.3 MB unpacked (2.8 MB compressed) |
| Other library models, furniture pictures, the PDF reader | when first used | at most 20 MB (`LATER_LIMIT`); the files kept longest go first |

`sw.js` lists every file with its hash, and only a file with that hash is kept or handed out. Requests that are not in the list are left to the browser: houses, anything a person opens, the project page, other sites. Nothing but GET requests to the site's own folder is touched. Paths under `api/` that the site does not have are answered with "not found" at once, as the site itself would.

## Shared views (#645)

The site publishes the shared page's code as `api/share-runtime`, so File > Share a view makes the file in the browser, also offline. `view.html#view=<address>` opens a view that lies somewhere else; without an address it takes a link or a file from the device. It is a page of its own, not `?view=` on the editor, so that none of the editor's code (and nothing that reads its storage) runs for an untrusted file, and it has its own strict `Content-Security-Policy`. The address is after `#`, so it is not sent to the site's host. See the agent guide for the checks.

## Updates

The version is a hash of all the files, so a deploy that changes nothing is no new version. A browser that finds a new `sw.js` downloads that version beside the running one, and it waits. The page says "A new version is ready" with Reload.

- Reload first makes sure that unsaved edits are stored as a draft. If they cannot be stored, it does not reload.
- With the editor open in another tab it asks for that tab to be closed, because all tabs change version together.
- Without an answer, the new version is used the next time the editor is started with no other tab open.
- A page never gets files of another version. A library file that a deploy has changed is refused until the page is reloaded.
- Drafts are in IndexedDB, which the service worker never touches.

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

Safari cannot be tested here. By hand on an iPhone or iPad: open the site once, Share > Add to Home Screen, open it from there **once while online** (the home screen app may not share Safari's storage), turn on flight mode, start it again, open an example, change it and save. After a deploy, start it and check the note and that a draft is still offered. Safari may delete a site's stored files, drafts and houses kept in the browser included, after seven days without a visit when it is not on the home screen.
