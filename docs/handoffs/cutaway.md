# cutaway (#48) — complete
- Goal: Sims-style cutaway in the 3D floor view; walls between camera and target lower to the cut and rise again.
- Ported from ha-house3d house-3d-card.js `_cutaway` (+ CUT, patchCutaway shader, cutLowered): same rules, 1.25 m cut (a floor's own `cut` wins), 5 /s easing, doors shrink with their wall.
- Files: src/app/cutaway.ts (pure `lowerWalls`, `wallBox`, `inLowered`; class `Cutaway`), small hooks in src/app/viewport.ts (`cutaway`, `runCutaway` in the render loop, prepare/release on roots, pick skips hidden hits) and one line in editor.ts (`walls` in setFloors).
- How: the walls' parts above the cut are in shared `upper` objects, so their material copies discard fragments inside one box per lowered wall (also in the shadow depth material); the boxes drop from the top to the cut.
- DECISION: active only with "Whole walls" ON (floor view). With it off the walls are already cut at 1.25 m, so there is nothing to lower; this is the card's behaviour too. Change `active` in Viewport.runCutaway if the owner wants otherwise.
- Tests: test/app-cutaway.test.ts (10, pure + Cutaway state); test/browser/cutaway.ts (`bun run test:cutaway`, bungalow orbit: lowered, picking above/below cut, back on orbit, off with toggle). bun test 1376 pass.
- Known: test:browser and test:cutaway currently fail on a page error "Cannot set properties of null (setting 'onclick')" from other workers' uncommitted main.ts/index.html (#site-editor button removed); not from this change. cutaway passes when that error is filtered.
