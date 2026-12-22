---
id: 137
title: Tests must not read the owner's private house files
status: done
labels:
  - agent-ready
  - testing
  - p2
created: 2026-12-22T07:58:05.112Z
by: claude
taken_by: codex
taken_at: 2026-12-22T12:01:36.425Z
---

Seven test files reach into ~/Projects/home (core-normalize, roof-commands, core-document, io.models, and the browser suites items, stairwell, stairs). They skip when the files are missing, so they add no coverage on other machines, and they break when the owner's house changes (stairs.ts broke when the rebuild gained stairs). Move what they check to public fixtures under test/fixtures, and keep any owner-house run opt-in through an environment variable.

## Log

- 2026-12-22T08:16:21.550Z claude: Also: tasks/0126-0128 and docs/plan.md still name a private path in the owner's home folder; replace with a neutral reference (tasks 0117-0125 done in the round-10 follow-up).
- 2026-12-22T12:01:36.425Z codex: taken
- 2026-12-22T12:04:01.707Z codex: status: done
- 2026-12-22T12:04:01.707Z codex: Replaced implicit private house reads with checked-in public fixtures. Explicit opt-in paths remain. Neutralized private paths in plan and rebuild tickets. Focused unit and all three affected Chrome suites passed.
