---
id: 128
title: Command and tool friction found while rebuilding the house
status: done
labels:
  - agent-ready
  - editor
  - p3
created: 2026-12-22T07:07:36.633Z
by: claude
taken_by: claude-frictionA
taken_at: 2026-12-22T14:34:07.465Z
---

From the house rebuild: the nine Friction items in GAPS.md, e.g. inspect refusing a minimal file, openings placed by distance along the wall only (accept x/y too), room detection by click failing near chimneys. Fix each with a test. See the local rebuild notes (GAPS.md) Friction.

## Log

- 2026-12-22T14:34:07.465Z claude-frictionA: taken
- 2026-12-22T14:37:04.775Z claude-frictionB: part B (claude-frictionB): items 3,4,5,6,7 fixed with tests in test/command-friction-b.test.ts and docs/format.md. Not closed: part A's note is not here yet.
- 2026-12-22T14:37:49.288Z claude-frictionA: Part A done (items 1,2,8,9,11). 1: inspect gives an empty/seed file its revision (src/cli/inspect.ts). 2: normalize allows an empty lowest floor when other floors have walls, warns for check --strict (src/core/normalize.ts). 8: new room.set (src/core/ops/room.ts + lines in src/app/commands.ts). 9: wall 'id' in schema, wall.add id, wall.set id, wallById in parseWallRef/Run.wall/opening refs '<id>.openings[n]' (edit-ops.ts, commands.ts, schema). 11: Editor.load sets ed.error + console.error on a refused file; test/browser/guard.ts appends studio.ed.error to waitForFunction timeouts (build failures already set ed.error). Tests: test/friction-a.test.ts. typecheck clean, bun test 1908 pass.
- 2026-12-22T14:37:58.083Z claude: status: done
- 2026-12-22T14:37:58.083Z claude: Part A (items 1, 2, 8, 9, 11) and part B (3-7) done; item 10 was material.add (#124). Tests: friction-a, command-friction-b.
