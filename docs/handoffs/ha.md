# #31 Home Assistant connection (claude-ha) — complete, waiting for inspector wiring
- Goal: read-only HA connection in the dev server; fuzzy entity picker for the house's HA fields. Task #31 stays open until the picker is wired into the inspector (menu rework worker, owns panel.ts/main.ts).
- Files: src/ha/{match,client,config}.ts; src/app/ha-{api,data,picker,settings,harness}.ts, ha-harness.html; 3 route lines + import in src/app/server.ts (`/api/ha/*`, `/dev/ha`, `ha` in /api/features); test/ha-fake.ts, test/ha-match.test.ts, test/ha-api.test.ts, test/browser/ha.ts, test/fixtures/ha/house.yaml; docs/ha-connection.md.
- Integration (panel.ts `field()`, string branch, after `t.onchange = …`, before `vals.append(t)`):
  `mountHaField(t, () => this.ed.doc?.raw(), path);`  (import { mountHaField } from './ha-picker.ts')
  It does nothing for paths that are no HA field. Picking sets t.value and fires input+change, so the existing onchange saves. Old pickers are cleaned up when their input leaves the page.
- Settings: `import { openHaSettings } from './ha-settings.ts'` → a File/Settings menu item `onclick = () => openHaSettings()`. Show it only when `/api/features` has `ha: true`.
- Verified: bun test test/ha-match.test.ts test/ha-api.test.ts (22 pass); bun test/browser/ha.ts passed (screenshots reviewed); bun run typecheck (only error is tool-rooms.ts:113, not mine); full bun test see task note.
- Risks: haFieldFor area boost needs `at`/`points`; door contacts get no area boost (openings have no point). Not run against a real HA (by rule).
- Next: wire the call above into panel.ts and a menu item; then close #31.
