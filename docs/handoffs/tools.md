# tools3 — tasks #46 (wall snap) and #49 (door slide/placement), worker claude-tools3 — DONE, uncommitted
- #46 causes: ranked snap had no centre-line candidate (only faces ±t/2; at 12 px reach a click on the centre went to a
  face or, zoomed in, the grid); 3D used the ray's floor point (behind the wall top); an end on a face doesn't join.
- #46 fixes (snap.ts, tool-base.ts, tool-walls.ts): kind 'on-wall-line' ranked with faces (nearer wins); inside a wall
  body reach >= t/4; 'perpendicular' along the normal of the anchor's wall (+ its crossing with other walls as
  'intersection'); Tool.pointerPoint uses the wall hit in 3D, tolAt(p) scales px at the point; endToCentre moves a
  face end of a non-parallel segment to the centre line (joins).
- #49: new tool-opening-drag.ts (OpeningSlider: ghost, swing arc, dimension lines, from-start/end tag, slide via ray
  vs wall line alongWallFromRay, pull to wall middle) used by Select (drag the selected opening), Move (any opening),
  Openings (hover side → door `opens`). New tool-opening-presets.ts (type/width/height/sill chips, Centre on wall);
  one-line hook + import in panel.ts. Pure helpers alongWallFromRay, slideCentre in tool-logic.ts.
- Tests: test/snap-walls.test.ts, test/opening-presets.test.ts, test/browser/tools-open.ts (run by test:tools);
  app-snap-rank.test.ts updated for the new kind. Verified 2026-12-21: typecheck clean, bun test 1397 pass,
  test:tools PASS, test:browser PASS. Screenshots tools-open-*.png in tmpdir reviewed.

# tools — W02, W04, W05, R04, R05, G07, G04 (snap use), task #8 (worker claude-tools) — DONE, uncommitted
- Files (mine): src/app/tools.ts (now only select/move/paint/measure + makeTools), new src/app/tool-base.ts (Tool,
  ranked snap via bestSnap, commit()), tool-logic.ts (pure: parseDraft, segmentProblem, parseOffset, room handles),
  tool-dry.ts (dryRun on a scratch copy), tool-overlay.ts (own THREE group + labels + pointer note),
  tool-input.ts (floating input), tool-ui.ts (toolNote/onToolNote/currentToolNote, TOOL_KEYS; main already reads it),
  tool-walls.ts, tool-openings.ts, tool-rooms.ts; tests test/tool-logic.test.ts, test/browser/tools.ts; package.json test:tools.
- Behaviour: every commit is ed.edit(applyCommands) = one undo step; previews/errors from dryRun of the same command.
  Walls: chain + typed "3.5", "3.5<90", "x 2 y 1"; joins/warnings preview; drag end/wall (Alt detach), follow + openings preview.
  Openings: ghost + spans (openingHost), click add, drag slide, digits type offset (1.2 / 0.8 e / 2 c), X hinge, Shift+X swing.
  Rooms: detect mode click = from_click (outline+area or leak gaps preview), drag = rect; outline mode; handles on the
  selected room: corners, edges, Alt-drag edge inserts a corner, Delete over a corner removes it; area delta preview.
- Verified 2026-12-21: bun test 1285 pass (tool-logic 19); typecheck: only test/ha-fake.ts (not mine);
  bun test/browser/tools.ts PASS; bun run test:browser PASS. Task #8 closed. Screenshots tools-*.png in tmpdir reviewed.
- Limits: edits.ts add/move helpers left in place (only test/app-edits.test.ts uses them).
