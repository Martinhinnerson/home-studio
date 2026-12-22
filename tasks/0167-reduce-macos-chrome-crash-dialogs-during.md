---
id: 167
title: Reduce macOS Chrome crash dialogs during browser checks
status: done
labels:
  - testing
  - agent-ready
created: 2026-12-22T12:16:53.824Z
by: owner
taken_by: claude-chrome
taken_at: 2026-12-22T13:01:06.889Z
---

Audit shutdown and timeouts in guard and test runner. Prefer a single isolated browser for focused checks, graceful close, and avoid killing Chrome outside the test process. Compare serial runs and capture evidence before claiming the crash is fixed.

## Log

- 2026-12-22T13:01:06.889Z claude-chrome: taken
- 2026-12-22T13:05:32.976Z claude-chrome: status: done
- 2026-12-22T13:05:32.976Z claude-chrome: Root cause: all 25 Chrome crash reports (12-21..12-22) are SIGABRT in RegisterApplication/TransformProcessType within 50ms of launch, parent bun, responsible process ChatGPT/Codex: Chrome launched in a Codex sandbox without window-server access, not a shutdown/kill problem. Fix: src/cli/chrome.ts (single launcher: crash-reporter/dialog flags, per-run marker, close->SIGTERM->SIGKILL of own tree only, refuses Chrome under CODEX_SANDBOX=seatbelt), used by guard.ts, preview.ts, thumbs.ts, all tests; run-checks.ts no longer pkills early. 0 new crash reports in my runs (24 before, 24 after).
