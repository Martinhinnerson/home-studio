---
id: 30
title: edit --json is rejected as 'invalid arguments' although output is already JSON; accept it as a no-op or name the bad flag in the error
status: done
labels:
  - agent-ready
  - cli
created: 2026-12-21T02:29:50.277Z
by: claude-guide
taken_by: claude-cli
taken_at: 2026-12-21T07:12:04.501Z
---

## Log

- 2026-12-21T07:12:04.501Z claude-cli: taken
- 2026-12-21T07:15:52.449Z claude-cli: status: done
- 2026-12-21T07:15:52.449Z claude-cli: src/cli/edit.ts: --json accepted as a no-op; invalid arguments now name the flag or argument. Test: test/cli-edit.test.ts '--json is accepted as a no-op'
