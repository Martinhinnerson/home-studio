---
id: 310
title: P1 · Incremental agent context by revision
status: done
labels:
  - roadmap
  - agents
  - p1
  - agent-ready
  - np-first
created: 2026-12-22T18:29:35.505Z
by: codex
taken_by: claude-p1
taken_at: 2026-12-22T19:14:39.435Z
---

Product roadmap P1 · docs/product-roadmap.md. K1 and K2 retain overall priority.

## Scope and acceptance

Return bounded added, changed and removed references, affected rooms and new warnings since a given revision. Test undo, deleted objects and expired or foreign revisions with explicit full-refresh fallback. Compare response bytes against full inspection.

Apply the shared round two checks. Use public fixtures and record verification in the task log.

## Log

- 2026-12-22T19:14:39.435Z claude-p1: taken
- 2026-12-22T19:16:54.761Z claude-p1: verified: typecheck clean; bun test --parallel=4 2019 pass. New test/cli-inspect-since.test.ts (delta, undo, item.delete, unknown/foreign/expired fallback). Bytes on public small-villa, one sofa move: delta 590 B vs 13475 B all-rows inspect (+359 B summary) = ~23x smaller. Store: $HOME_STUDIO_CACHE or <tmpdir>/home-studio-revisions, 24 newest.
- 2026-12-22T19:16:54.799Z claude-p1: status: done
- 2026-12-22T19:16:54.799Z claude-p1: inspect --since REV; files: src/cli/revision-store.ts, src/cli/inspect.ts, src/cli/edit.ts, test/cli-inspect-since.test.ts, docs/agent-guide.md
