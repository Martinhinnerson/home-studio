# devmodel (task #140): devices take a library model

Status: done, verified.

- `device.add` / `device.set` take `model` (`lib:<id>` or a `.glb` path relative to the house file; null removes it on set). An unknown `lib:` id is refused: "there is no library model 'lib:x' (see `library list`)".
- The builder, spec (`Item.model`), normalize and the schema already passed `model` through for devices (they build with the same `buildThing` as furniture), so nothing changed there; the entity and kind stay on the device, so twin.json and the HA card keep working.
- Properties panel: a "Model" text field for a device (no picker).
- Files: src/core/edit-ops.ts, src/app/commands.ts (device lines only), src/app/panel.ts, docs/format.md (Devices), test/devices-commands.test.ts, test/browser/devmodel.ts, tools/browser-suites.ts (row `devmodel`).
- Verified: typecheck clean; `bun tools/browser.ts devmodel` passes; full `bun test` had 2 failures from concurrent task #139 (unknown material 'plaster', editor build test), not from this change.
