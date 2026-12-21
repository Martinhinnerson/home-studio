---
id: 81
title: Run the live house and dashboard directly inside Home Studio
status: done
labels:
  - ha
  - agent-ready
  - p1
created: 2026-12-21T14:55:17.424Z
by: codex
taken_by: claude-livemode
taken_at: 2026-12-21T17:36:08.757Z
---

After #79 and #80. Offer Live in Render using the configured connection and current draft. Show source and connection status. Use real lamp, opening, occupancy, temperature, power, sun and weather updates. Exercise live dashboard navigation and inspect devices in Chrome against fake HA. Verify state changes without a model rebuild, blocked actions while observing, explicit simulation switching, and stale indicators on disconnect.

## Log

- 2026-12-21T17:36:08.757Z claude-livemode: taken
- 2026-12-21T17:48:57.981Z claude-livemode: Live in Render: render-live.ts + render-mode.ts; test:live in Chrome vs fake HA (states, no-rebuild state change, inspect, observe-only, stale/disconnected, resync, simulated switch, leave, reload, no token). See docs/handoffs/livemode.md.
- 2026-12-21T17:48:58.088Z claude-livemode: status: done
- 2026-12-21T17:48:58.088Z claude-livemode: Files: src/app/render-live.ts, src/app/render-mode.ts, src/app/style.css, src/app/server.ts (test timings), test/browser/live.ts, test/fixtures/live/house.yaml, test/app-render-live.test.ts, test/browser/render.ts, package.json, docs/ha-connection.md. Uncommitted: commit after #78/#79.
