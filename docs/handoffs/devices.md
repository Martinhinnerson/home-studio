# Task #38 — devices editor implemented (Codex worker)
- Devices tool (B) places lamps, model-backed devices, motion, leak and power sensors and drags plan selections. String lamps take two points. Plan uses a Devices layer for symbols and footprints, controls the same layer for picking, and outlines device/sensor selections.
- Inspector edits kind and binds entities through the existing HA picker. Clearing bindings and deleting a bound entry require confirmation. Motion sensors use the room under placement and follow a move into another room. Power sensors retain XYZ when moving and export only when bound.
- Device-owned files: src/app/{commands,editor,index,inspector,panel,plan-devices,plan-pick,shortcuts,tool-devices,tools} (index.html, others .ts), src/core/{edit-ops,spec}.ts, src/geom/{floor,lamps}.ts, schema/house.schema.json, test/devices-commands.test.ts, test/browser/devices.ts. Schema also has lead's shell handling.
- Shared hooks: src/app/{main,plan,plan-items}.ts, src/app/style.css and test/browser/editor.ts. Lead owns CLI plan parity and preview integration.
- PASS: bun test test/devices-commands.test.ts (13 tests), bun run typecheck, git diff --check, standalone Chrome device test, full bun run test:browser (Chrome, escalated).
- PASS: full bun test with local services and reference tools available, 1413 tests, zero failures.
- No commits or ticket changes made by this worker. Lead to checkpoint verified paths after shared-file integration.
