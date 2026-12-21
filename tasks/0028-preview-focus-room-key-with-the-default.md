---
id: 28
title: "preview --focus <room key> with the default iso view fails with 'evaluate: Error: No visible item with ID shed' and exit 1; say 'room keys need --view plan' (help already says plan-only)"
status: done
labels:
  - agent-ready
  - cli
created: 2026-12-21T02:29:48.258Z
by: claude-guide
taken_by: claude-cli
taken_at: 2026-12-21T07:12:04.334Z
---

## Log

- 2026-12-21T07:12:04.334Z claude-cli: taken
- 2026-12-21T07:15:52.366Z claude-cli: status: done
- 2026-12-21T07:15:52.366Z claude-cli: src/cli/preview.ts: iso view with --focus <room key> exits 2 before Chrome with 'room keys need --view plan'. Test: test/cli-preview-plan.test.ts 'a room key with the default iso view'
