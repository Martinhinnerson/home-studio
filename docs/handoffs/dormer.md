# dormer (claude-dormer): #131 checkpoint suite table, #136 dormer front on an outer wall

Status: both done, uncommitted (no git state changes allowed for this worker; the lead commits).

#131
- Cause: checkpoint imported tools/browser-suites.ts from the working tree, so another worker's unfinished row (test file not staged) failed every matching commit.
- Fix: tools/suite-table.ts `loadSuiteTable(dir)` imports the table from the isolated copy and drops rows whose test/browser/<script>.ts is not there, printing "checkpoint: skipping browser suite ...". tools/checkpoint.ts uses it. tools/browser.ts (a local runner) still reads the working tree.
- Test: test/suite-table.test.ts (fake tree in a temp dir). Docs: docs/testing.md (Checkpoint).

#136
- Cause: src/geom/site.ts dormerRooms started the dormer's flat ceiling at the dormer front's outer face, so the outer wall's centre line (sampled by floor.ts `piece`) was inside that room and the wall ran up to the dormer's eaves through the front, hiding its window.
- Fix: the room starts behind the front (vf + DORMER_WALL): the wall under the front is cut by the slope (knee) and the front (zb up) stands on it. One line in site.ts; floor.ts not touched.
- Limit: a wall whose centre line lies more than 0.1 m behind the front (setback smaller than half the wall thickness minus 0.1) still rises. Not handled.
- Test: test/dormer-front.test.ts + test/fixtures/model/dormer-front.yaml. Shots (after the fix): scratchpad dormer/after-{owner,villa}-N.png: the dormer window shows in both.
