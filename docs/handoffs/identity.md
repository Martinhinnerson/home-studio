# Identity and CLI checkpoint

C01, C02, F03, A01–A04 and the move/turn portion of C03 are implemented. The browser adapter for C04 can call applyCommands inside Editor.edit to use its rollback boundary. stageCommands takes source text and returns a separate validated document and compact receipt. No new create operations are part of this batch.

Run `bun test test/cli-edit.test.ts test/cli-inspect.test.ts test/editor-identity.test.ts` and `bun run typecheck`. The command syntax and examples are in `bun src/cli/main.ts edit --help` and `bun src/cli/main.ts inspect --help`.

Editing is dry by default. A write requires --write and --expect with the exact source revision from inspect. Successful writes report the new revision. A stale revision or lock exits 3. Adjacent lock files contain the process ID. After a crash check for an active writer before removing an abandoned lock. A crash may leave an adjacent temporary file. The original remains intact until rename. Cooperating CLI processes are serialized. External editors can still race the final check and rename. File mode bits are preserved, custom ACLs and extended attributes are not copied. Linked files are rejected.

Inspection uses approximate item bounds and host-wall bounds for openings. See src/core/references.ts for revision-aware refs. Core transformations preserve unchanged trailing coordinate values. Remaining work includes richer commands, browser parity checks and accurate opening bounds.

P02 added src/app/plan-walls.ts with wallSvg(floor), an SVG fragment in Y-up metres. Tests cover reversed axes, angled joins, leafless passage, T junction, window and swing directions. The symbol uses the configured swing capped at 180 degrees. Mitre math mirrors src/geom/floor.ts and must track future changes there.
