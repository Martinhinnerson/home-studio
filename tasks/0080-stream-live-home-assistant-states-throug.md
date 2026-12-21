---
id: 80
title: Stream live Home Assistant states through the existing connection
status: open
labels:
  - ha
  - agent-ready
  - p1
created: 2026-12-21T14:55:17.394Z
by: codex
---

After #77 and #31. Extend the server connection with an initial snapshot and incremental state updates scoped to the current house and supported dashboard features. Keep credentials server-side. Test with fake HA for unknown states, changed bindings, auth failure, reconnect with resync, disconnect, house switch and subscription cleanup. No service calls.

## Log

