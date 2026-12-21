---
id: 29
title: query violations exits 0 when it finds problems; add a flag (or document) so agents can gate on the exit code
status: done
labels:
  - agent-ready
  - cli
created: 2026-12-21T02:29:50.234Z
by: claude-guide
taken_by: claude-cli
taken_at: 2026-12-21T07:12:04.418Z
---

## Log

- 2026-12-21T07:12:04.418Z claude-cli: taken
- 2026-12-21T07:15:52.407Z claude-cli: status: done
- 2026-12-21T07:15:52.407Z claude-cli: src/cli/query.ts: violations --fail exits 1 when overlaps, doors, outside, in-wall or wall issues are found; --fail documented in --help; rejected for other commands. Test: test/cli-query.test.ts 'violations --fail exits 1'
