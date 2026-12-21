# bugs (claude-bugs) — complete, uncommitted
- Goal: owner tasks #89, #91, #93, #95. Rules: no src/viewer, src/ha, render-*, ha-*; no git writes.
- #89 Ctrl/Cmd+Z now takes back the last task mark (src/app/task-marks.ts) while the drawer is open or a mark is being drawn; not inside text fields. Rectangles already lie on walls/roofs in 3D, plan and outside (tested); no flat-floor-only cause found.
- #91 Entering the Site level no longer reframes the camera (src/app/main.ts setSite); floors already kept it. Home / fit button frames the garden (test/browser/site.ts clicks #frame).
- #93 src/app/door-flip.ts (opening.set flip via ed.edit + applyCommands); Properties "Flip: Hinge / Swing" (panel.ts), X / Shift+X in every tool (main.ts), help row (shortcuts.ts).
- #95 Move picked items before doors in the plan (autoLayer items); tool-move.ts openingPick takes an opening under the pointer first; ew-resize cursor.
- Tests: test/browser/bugs.ts (in test:browser). Screenshots: scratchpad/bugs/. typecheck, bun test (1478), test:browser, test:tools, test:site, tasks.ts pass.
- Next: nothing; commit with `bun run checkpoint --browser` on the paths above if wanted.
