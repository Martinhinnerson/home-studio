---
id: 82
title: Control bound Home Assistant devices from the live viewer
status: open
labels:
  - ha
  - agent-ready
  - p1
created: 2026-12-21T14:55:17.454Z
by: codex
---

After #81. Add explicit session opt-in for real controls with visible instance and target. Start with a bound light toggle and brightness. Authorize registered actions and targets on the server, reject arbitrary service requests, and show pending, confirmed, denied and timeout outcomes. Test with fake HA. Simulation, editing, disconnect and reload must never send or replay commands. Document unsupported dashboard actions.

## Log

