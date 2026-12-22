---
id: 203
title: "HA card: view-only, drop the card's edit mode"
status: taken
labels:
  - agent-ready
  - ha
created: 2026-12-22T17:51:42.261Z
by: claude
taken_by: claude-viewcard
taken_at: 2026-12-22T17:52:13.371Z
---

From #41: the owner edits only in home-studio for now. In ha-house3d remove the card's edit mode (house-3d-edit*.js, gizmo, sketch, edits storage and their tests), keeping view, live states, device control and the dashboard. README note that editing is done in home-studio. Accept: pytest passes, the card loads in the parity check, no edit buttons; nothing published to HA without the owner's go-ahead.

## Log

- 2026-12-22T17:52:13.371Z claude-viewcard: taken
