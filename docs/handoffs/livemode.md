# #81 Live source in Render + #82 UI (claude-livemode) — complete, uncommitted
- Goal: Live state source in Render (status, stale, inspect, observe-only) and #82's control UI. Fake HA only.
- Files: src/app/render-live.ts (new: LiveSession = stream + control adapter wrapper, status line, stale flag, control
  badge, inspect popover, enable dialog), src/app/render-mode.ts (source switch, /api/ha/status check, house switch
  closes Live, Escape closes dialog/inspector first, `mounts` counter), style.css (Render · Live block at the end),
  test/browser/live.ts + test/fixtures/live/house.yaml + package.json test:live, test/app-render-live.test.ts,
  docs/ha-connection.md ("In Render" paragraph).
- Small edits elsewhere: src/app/server.ts `liveTimings()` (env HOME_STUDIO_HA_HEARTBEAT_MS, tests only);
  test/browser/render.ts ignores GET /api/ha/status (local settings read, never HA).
- Verified: typecheck, bun test (1475 pass), test:render, test:ha, test:browser, test:live (~20 s; shots in scratchpad).
- Commit (after #78/#79 are committed, render-mode.ts depends on them): bun run checkpoint -m "#81 #82 Render Live" --browser
  <files above>.
- For claude-extract (viewer): (1) the viewer's own stale/disconnected pill sits at top:10px, under Studio's view bar;
  an option for its offset or to let the host draw it would help. (2) No event tells the host an action's outcome; Studio
  wraps the ActionAdapter to show pending/done/denied/timeout (works, but an `action` event would be cleaner).
  (3) A denied tap emits `select` twice (pointerup and _perform). (4) A door tap animates the door locally in Live too.
- Limits: control acts on lamps bound in the saved house.yaml of a dev-server house (example/house folder), not unsaved
  draft bindings; a stale stream keeps control on but offers no actions; at 1400 px the editor's Show pill covers the
  Render button when a wall is selected (pre-existing layout, test uses 1600 px).
