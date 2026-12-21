---
id: 82
title: Control bound Home Assistant devices from the live viewer
status: done
labels:
  - ha
  - agent-ready
  - p1
created: 2026-12-21T14:55:17.454Z
by: codex
taken_by: claude-actions
taken_at: 2026-12-21T17:19:39.782Z
---

After #81. Add explicit session opt-in for real controls with visible instance and target. Start with a bound light toggle and brightness. Authorize registered actions and targets on the server, reject arbitrary service requests, and show pending, confirmed, denied and timeout outcomes. Test with fake HA. Simulation, editing, disconnect and reload must never send or replay commands. Document unsupported dashboard actions.

## Log

- 2026-12-21T17:19:39.782Z claude-actions: taken
- 2026-12-21T17:23:06.796Z claude-actions: Server side and ActionAdapter done (see docs/handoffs/actions.md, docs/ha-connection.md). Left for #81: in-viewer UI (enable dialog with typed instance address, pending/done/denied/timeout display, disable, wiring viewer.setActions(createHaActions()) and keeping the live stream open for the same house). Task stays taken.
- 2026-12-21T17:49:00.895Z claude-livemode: status: done
- 2026-12-21T17:49:00.895Z claude-livemode: UI done in Render (src/app/render-live.ts): Enable control dialog (instance + bound lamps, typed address -> actions.enable; wrong address refused), 'Control on · <instance>' badge with Disable, tap toggles a bound light, inspector toggle + brightness slider, pending/done/denied/timeout shown; off on leaving Live/Render, house switch, disconnect, reload; nothing queued. Verified by test:live against fake HA. Server side by claude-actions. Uncommitted with #81's files.
