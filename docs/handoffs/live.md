# #80 Live HA states (claude-live) — done
- Goal: scoped live states from the existing HA connection to the browser; read only, token server-side.
- Files: src/ha/live.ts (hub: one shared socket, heartbeat, stale, reconnect, scoping, attribute allow-list); src/ha/client.ts (+`ping` in READ_ONLY, `states()`, `ping()`, `onActivity`); src/app/ha-api.ts (`GET /api/ha/live` SSE, `hub.reset()` on settings save); src/app/server.ts (route passes `server` so the stream has no idle timeout); src/app/ha-live.ts (browser StateSource adapter over fetch, `houseEntities`); test/ha-fake.ts (pings, mute, dropClients, LIVE_STATES, subscription counts); test/ha-live.test.ts (16 tests); docs/ha-connection.md.
- Verified: bun test test/ha-live.test.ts (16 pass, 3 runs), typecheck, bun test, bun run test:ha.
- Not wired: no UI calls createHaLive yet (#81 integrates). Call `setScope(houseId, houseEntities(raw))` on house open/edit.
- Limits: dev server only; max 8 streams; a re-scope reopens the HA socket; never run against a real HA.
