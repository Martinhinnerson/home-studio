# Editor reliability handoff

Completed B01–B04, B09–B11 and the furniture elevation subset of F04/F06. Work is in the shared working tree. Changes cover files.ts, editor.ts, the saving section of main.ts and elevation.ts in src/app. Panel integration belongs to the coordinator.

Run `bun test test/app-*.test.ts` and `bun run typecheck`. The B04 run passed 57 app tests. Full type checking passed after the concurrent plan-items module landed. Focused fixtures cover save, conflicts, selection, build state and elevation.

- Browser conflict detection checks the file contents before writing. File System Access cannot guarantee atomic comparison with concurrent external writes. Exercise the dialog manually.
- Preview callers should wait for ed.ready and a completed frame, stop on ed.error and guard direct viewport picking while stale.
- Selection follows explicit IDs within the same list. Anonymous and derived entries are cleared on ambiguous list changes. An anonymous same-slot replacement with entirely new values can be indistinguishable from a field edit. A future operation-level identity map could resolve that case.
- Height controls use known dimensions only. Unknown model heights, lamps and imports need type-specific support.
- B04 uses a unique IndexedDB key per opening and flushes snapshots in order. Startup offers draft selection, discard, restore and optional model-folder relinking. Restored files always use Save As. Test the native picker and multiple tabs manually. Visibility flush is best-effort on abrupt browser termination. Simultaneous restores of the same draft across tabs share its key.
