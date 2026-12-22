---
id: 351
title: check --strict misses unknown furniture types and misspelled keys
status: done
labels:
  - agent-ready
  - cli
  - bug
created: 2026-12-22T20:00:34.491Z
by: claude-r1
taken_by: claude-check
taken_at: 2026-12-22T20:00:46.541Z
---

From #270 (docs/legacy-inventory.md). check --strict exits 0 for a furniture type that build rejects, and for a misspelled floor key such as heigt. Accept: both are reported with their path and exit 2 under --strict, warnings without it; every public example and valid fixture still passes.

## Log

- 2026-12-22T20:00:46.541Z claude-check: taken
- 2026-12-22T23:41:51.242Z claude-check: status: done (commit 8c6d551)
