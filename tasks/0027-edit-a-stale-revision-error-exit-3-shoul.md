---
id: 27
title: "edit: a stale_revision error (exit 3) should include the current revision so an agent can retry without a separate inspect call"
status: done
labels:
  - agent-ready
  - cli
created: 2026-12-21T02:29:48.213Z
by: claude-guide
taken_by: claude-cli
taken_at: 2026-12-21T07:12:04.241Z
---

## Log

- 2026-12-21T07:12:04.241Z claude-cli: taken
- 2026-12-21T07:15:52.323Z claude-cli: status: done
- 2026-12-21T07:15:52.323Z claude-cli: src/cli/edit.ts: stale_revision error now includes error.revision (current file revision, re-read on conflict). Test: test/cli-edit.test.ts 'a stale revision reports the current revision'
