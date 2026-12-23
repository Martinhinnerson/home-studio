# 398 editor — Save as project, export, folder import: complete, uncommitted (on main d653194)
- Done: File > Save as project (save-project{,-ui}.ts, Editor.moveTo, History.map); project archive export
  without private files, position left out unless asked (project-export.ts); read-only folder import for
  Safari/Firefox (folder-import.ts); shared parseManifest; underlay images to assets/references/ in projects.
- Fixed: model.ts handed the source's own bytes to the worker, emptying files of an opened archive.
- Verified: unit app-save-project, app-recent, app-i18n, underlay, archive, app-model, app-drafts; typecheck;
  browser save-project, recent, underlay, archive, first-room, swedish, static, editor, keyboard-overlays,
  header, build, menu-consistency. No whole `bun test`, no real Safari/Firefox (emulated in Chrome).
- Left: `pack` (src/cli/archive.ts) strips the position from house.yaml only, not from alts/.
- A tab still running the old code cannot open the version 2 database until reloaded (its drafts are off).
