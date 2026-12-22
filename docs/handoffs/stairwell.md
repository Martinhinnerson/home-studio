# #133 stairs cut at the view height, #132 stairwell openings (claude-stairwell), not committed

- #133: floor.ts `Cut` splits a stair, its railing and its underside at the floor's `cut`: `Stairs N` (below, extras
  `stair_cut`) and `Stairs N upper` (extras `upper: 1`, role stairs). viewport.ts hides `upper` parts in the floor view,
  shows them with whole walls and (new line) from outside for role stairs. twin.ts stairsOf folds the two objects back
  into one stair for building.json and skips well railings (extras `well`).
- #132, chosen: AUTOMATIC from the stairs below, not a floor void element. Why: the stair is the single source of the
  geometry (no void to keep in step when the stair moves), existing houses open correctly, and a void element can still
  be added later. Keys on the stair: `well: false`, `well_rail: false`, `well_rail_height` (0.9), `well_rail_material`
  (steel). geom/stairwell.ts: opening = treads more than 2 cm under the floor above (merged rects); floor reached = level within
  0.35 m of the stair's top; rail = opening edge minus walls and the arrival side. normalize fills `floor.wells` (derived).
- Builder: room floors and room glow planes cut by wells (`laid`); `Stairwell railing N` (posts, handrail, mid rail).
  Plan: plan-items.ts `wellSvg` (opening, cross, heavy balustrade line); render-plan passes wells.
- Command: `stairwell.set` {stair, open, rail, height, material} in src/core/ops/stairwell.ts; commands.ts added lines only.
- Tests: test/stairwell.test.ts (12), test/browser/stairwell.ts (+ row in tools/browser-suites.ts); goldens fold the cut
  stair (test/floor-ref.ts foldStairCut); model2-stair-railings builds with cut 9 (post order). Docs: format.md, schema.
- Limits: a hollow `points` room is not cut; a split-level hall's lower stair (reaches no floor) opens nothing;
  the HA card (viewer/core.ts) still hides a stair's upper part outside (only the editor shows it); rail only along straight rect edges.
- Screenshots: scratchpad/stairwell/ (1-6 small-villa, 7-* rebuilt house with the hall batch).
