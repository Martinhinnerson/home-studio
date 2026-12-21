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
