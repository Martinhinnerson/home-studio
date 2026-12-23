# 398 editor (step 8, part) — complete, uncommitted
- Scope: open project folders, Open recent, draft offer (database v2), camera per project id. Not "Save as project".
- Files: src/app/{project-manifest,draft-match,draft-offer,idb,recent,recent-ui}.ts, recent.css; small edits to
  files, editor, main, views-memory, index.html, lang/sv.ts; test/app-recent.test.ts, test/browser/recent.ts.
- project-manifest.ts repeats a few checks of src/io/project.ts parseManifest (node:fs): swap for the browser-safe
  module when it lands.
- Verified: app-{recent,i18n,drafts} unit tests, typecheck; browser recent, archive, underlay, first-room,
  views-panel, swedish, editor, keyboard-overlays, static, header, show-placement. No whole `bun test`.
- Left: Save as project; Export archive of a project adds no project.yaml (reopens as loose, step 5); folder
  import for Safari; underlay images of a project still go to references/, not assets/references/.
- A tab still running the old code cannot open the version 2 database until reloaded (its drafts are off).
