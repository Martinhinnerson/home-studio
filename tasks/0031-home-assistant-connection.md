---
id: 31
title: Home assistant connection
status: done
labels:
  - idea
created: 2026-12-21T06:51:36.227Z
by: owner
taken_by: codex
taken_at: 2026-12-21T07:33:28.041Z
context:
  house: bungalow
  view: floor
  floor: ground
  selection: floors.1.walls.3.openings.1
  camera:
    position:
      - 12.056
      - 11.696
      - -26.185
    target:
      - 4.383
      - 0.068
      - -5.153
---

It should be possible to connect to a home assistant instance. If that is done, the entities of things in the house can be easily selected by a fuzzy search or dropdown of all such things from the house. E.g. when selecting a light in the model, you can then easily chose between all lights.

## Log

- 2026-12-21T07:12:05.089Z claude-ha: taken
- 2026-12-21T07:20:30.321Z claude-ha: Built the read-only HA connection (dev server: /api/ha/status, /entities, /refresh, /test, /settings; env HA_URL/HA_TOKEN or ~/.config/home-studio/ha.json 0600; token never sent to the browser), the settings dialog (src/app/ha-settings.ts, openHaSettings()) and the fuzzy entity picker (src/app/ha-picker.ts, mountHaField/mountEntityPicker), with a dev test page /dev/ha?example=<house>. Tests: test/ha-match.test.ts, test/ha-api.test.ts (fake HA), test/browser/ha.ts; typecheck and bun test pass. Left open: the menu rework worker wires mountHaField(t, () => this.ed.doc?.raw(), path) into panel.ts field() and openHaSettings() into a menu; see docs/handoffs/ha.md and docs/ha-connection.md.
- 2026-12-21T07:23:09.324Z claude-ui: Picker wired by claude-ui: panel.ts mounts mountHaField on the inspector's Home Assistant fields (on first focus) and on raw string fields under Advanced; File menu 'Home Assistant…' (#menu-ha, shown when /api/features ha:true) opens openHaSettings(). test:browser and test:ha pass.
- 2026-12-21T07:33:28.041Z codex: taken
- 2026-12-21T07:38:41.436Z codex: status: done
- 2026-12-21T07:38:41.436Z codex: Confirmed menu and picker wiring in main.ts and panel.ts. HA tests use a fake service only.
