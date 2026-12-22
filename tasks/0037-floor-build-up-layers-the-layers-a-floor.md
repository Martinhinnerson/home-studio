---
id: 37
title: "Floor build-up layers: the layers a floor is built of, shown lifted apart in 3D"
status: done
labels:
  - agent-ready
  - model
created: 2026-12-21T07:19:22.081Z
by: claude
taken_by: claude-buildup
taken_at: 2026-12-22T14:38:15.287Z
---

The card could show a floor's build-up (screed, insulation, joists ...) lifted apart. The format has no build-up layers. Add them to the format (per floor or per room, with zones for renovated parts), the builder, IFC (layered materials) and the info panel.

## Log

- 2026-12-22T14:38:15.287Z claude-buildup: taken
- 2026-12-22T14:53:48.479Z claude-buildup: status: done
- 2026-12-22T14:53:48.479Z claude-buildup: Build-up layers: format (floor/room buildup, buildup_zones), slab-gap warning, layered parts (role floor_layer), twin/building additive, IFC layer sets, viewer Show build-up toggle (core._setBuildup, viewer 1.3.0), floor.set/room.set + Properties list. Files: src/core/buildup.ts, src/geom/buildup.ts, src/app/panel-buildup.ts, spec/normalize/settings/room ops, floor.ts, scene.ts, twin.ts, ifc.ts, viewer core/host-names/index, viewport.ts, panel.ts, commands.ts, schema, docs/format.md, docs/viewer-contract.md, test/buildup.test.ts, test/fixtures/model/buildup.yaml. Typecheck clean, 1924 tests pass; byte-identical without build-up.
