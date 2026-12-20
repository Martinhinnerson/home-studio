# Task run by claude-tasks (#17, #11, #16, #14, #9)

- #17 The tasks panel asks `GET /api/features` (`{tasks: dev}`, always 200) instead of probing /api/tasks, so no 404 is logged; the /api/tasks exemption in test/browser/editor.ts is gone.
- #11 Task detail view has label chips; a click PATCHes `labels`. Covered in test/browser/tasks.ts.
- #16 `check`/`build --strict`: non-lenient load (schema problems fail first) and warnings fail too; exit 2. Default is unchanged: it already failed on schema problems. test/cli-strict.test.ts.
- #14 `home-studio library [--json]` (src/cli/library.ts). ha-house3d's scripts/studio_library.py calls it.
- #9 `bun run build:app` bundles index.html and build-worker.ts into out/app/ (worker URL is relative, so it just works). `bun run test:static` (test/browser/static.ts) checks the worker starts from a static build.
