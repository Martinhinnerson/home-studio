---
id: 148
title: Lawn and grass take their material's colour
status: done
labels:
  - agent-ready
  - builder
  - p3
created: 2026-12-22T08:43:34.239Z
by: claude
taken_by: claude-lawncolour
taken_at: 2026-12-22T08:45:58.530Z
---

From the outside rebuild: the grass pattern ignores the lawn material's colour, so the owner's paler grass can't be matched. Let patternFor recolour the grass/lawn pattern to the material's colour.

## Log

- 2026-12-22T08:45:58.530Z claude-lawncolour: taken
- 2026-12-22T08:47:23.579Z claude-lawncolour: status: done
- 2026-12-22T08:47:23.579Z claude-lawncolour: Grass and lawn patterns now take the material colour. src/app/patterns.ts: new recolorGrass() shifts base, patches and specks by the target's difference from the base (linear light); patternFor's grass branch uses it when the colour is far from the grass base (same 0.3 threshold as other patterns); texture cache key now includes base/patches/specks so differently coloured lawns don't share a texture. Library colours and no-colour materials return the same pattern object as before. Tests: test/app-patterns.test.ts (pale lawn paler with patches kept, dark grass darker, no-colour/library colours unchanged). typecheck clean; bun test --parallel=4: 1731 pass, 0 fail. Screenshot: /private/tmp/claude-501/s/845783778423/scratchpad/lawncolour/lawn-colour.png. HA viewer (src/viewer/core.ts) still ignores grass colour: its far check only applies to patterns with colors; needs the same change, not done here.
- 2026-12-22T08:49:56.724Z claude-lawncolour: Follow-up from the coordinator: the HA viewer now colours grass/lawn too. The shared colour maths moved to src/geom/grass-colour.ts (recolorGrass, grassFor, hex helpers); patterns.ts imports it; src/viewer/core.ts applies grassFor in its pattern loop only when the mesh has no map (the viewer sets colour to white once a texture is applied, so the colour is applied once). Test: test/viewer-grass.test.ts. bun run build:viewer ok; bun tools/browser.ts viewer ok; typecheck rc 0; bun test --parallel=4: 1744 pass.
