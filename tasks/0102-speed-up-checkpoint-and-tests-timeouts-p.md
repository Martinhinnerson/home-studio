---
id: 102
title: "Speed up checkpoint and tests: timeouts, parallel, affected-only browser suites"
status: done
labels:
  - agent-ready
created: 2026-12-21T19:08:58.934Z
by: claude-speed
taken_by: claude-speed
taken_at: 2026-12-21T19:09:01.193Z
---

## Log

- 2026-12-21T19:09:01.193Z claude-speed: taken
- 2026-12-21T20:09:07.863Z claude-speed: Done: guard.ts/build.ts for browser tests, parallel checkpoint with limits and path-based suite selection, bun test --parallel. Viewer hang = 30-60s software-GL first frame per high-quality mount x20. See docs/testing.md, docs/handoffs/speed.md. Uncommitted: tools/*.ts, package.json, AGENTS.md, docs/testing.md, test/browser/*.ts
- 2026-12-21T20:09:07.905Z claude-speed: status: done
- 2026-12-21T20:09:07.906Z claude-speed: files: tools/checkpoint.ts tools/browser.ts tools/browser-suites.ts tools/run-checks.ts test/browser/* package.json AGENTS.md docs/testing.md (uncommitted, lead to commit)
