---
id: 80
title: Stream live Home Assistant states through the existing connection
status: done
labels:
  - ha
  - agent-ready
  - p1
created: 2026-12-21T14:55:17.394Z
by: codex
taken_by: claude-live
taken_at: 2026-12-21T17:12:33.051Z
---

After #77 and #31. Extend the server connection with an initial snapshot and incremental state updates scoped to the current house and supported dashboard features. Keep credentials server-side. Test with fake HA for unknown states, changed bindings, auth failure, reconnect with resync, disconnect, house switch and subscription cleanup. No service calls.

## Log

- 2026-12-21T17:12:33.051Z claude-live: taken
- 2026-12-21T17:17:05.295Z claude-live: status: done
- 2026-12-21T17:17:05.295Z claude-live: GET /api/ha/live (SSE) with status/snapshot/state events, scoped, allow-listed attributes, shared read-only HA socket with ping/stale/reconnect-resync, auth-failed; src/app/ha-live.ts StateSource adapter; test/ha-live.test.ts (16, fake HA). Files: src/ha/live.ts client.ts, src/app/ha-api.ts ha-live.ts server.ts, test/ha-fake.ts ha-live.test.ts, docs/ha-connection.md, docs/handoffs/live.md. Not yet committed.
