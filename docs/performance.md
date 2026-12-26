# Speed of the editor

What a person waits for in Studio, where that time goes, what was done about it (December 2026, #772, #776, #777) and what is left. The 3D picture's own quality and frame budgets are in [rendering-profiles.md](rendering-profiles.md).

## Goals

On a large house: an edit shows within about 100 ms and at most 200 ms; a drag keeps up (16 to 33 ms a step); nothing holds the page for more than 200 ms; what takes longer runs in the build worker, and the picture is never wrong meanwhile. The file, undo, ids, comments and the built house are exactly what a full rebuild gives.

## Measure it

```
bun run perf <house folder | house.yaml | example name>     # any house; nothing is written to it
bun run perf --synthetic                                    # the made-up large house (test/perf-house.ts)
bun run perf <house> --view plan --floor <id> --only delete,undo --dev
bun run perf <house> --app ../other-checkout                # the same script on another commit, to compare
bun run perf <house> --profile <folder>                     # a CPU profile of the page per action (Chrome DevTools)
```

It opens the house in headless Chrome and, per action, prints **sync** (how long the handler held the page), **seen** (the first frame that draws the change: the plan, or in 3D the model), **done** (everything built and at rest), the **longest task**, and the stages with their counts. `--dev` serves the house as `bun run dev` does, with its alternatives. Times are one run on a shared machine: compare runs taken in the same minutes and trust the counts more. Never from a sandboxed shell, and not while a landing runs.

The stages come from `src/app/perf.ts` (`stage`, `note`, `tally`): always on, two clock reads each. In the editor's console: `studio.perf.reset()`, do something, `studio.perf.read()`.

| Stage | What it is |
|---|---|
| edit | `Editor.edit`: the change itself, the rules, the confirmed measurements, the check of the held file against a full parse (`HouseDocument.check`), the undo step |
| file read as data | a walk of the whole parsed file into plain data (`ed.raw`); once per state of the file |
| told doc / selection / model / status | every listener of the editor for that event (panels, tools, overlays) |
| panel | one draw of the side panel's tab |
| plan, plan at once | the plan's SVG; "at once" is the draw straight after a change, before the model |
| read the house | `doc.house()`: normalize, cached per state of the file |
| build (in the worker), build (waited) | `build()` in the worker, and the wait for it seen from the page |
| floors sent, objects sent | floor roots that changed, and the objects of them that were sent |
| show the model | `Viewport.applyRoots`: three.js objects for what was sent, visibility, surroundings |
| from the change to its model | from the edit to its model on screen |
| read an alternative | House tab: an old whole-house alternative read (once each) |

## What was measured

Three houses: a large private one (a copy, never in the repository), a made-up large house (`test/perf-house.ts`) and the examples. Plan and 3D. Headless Chrome on an Apple M2 shared with many other jobs (load average 25 to 250 during the work), so the CPU times below are the quickest seen and comparisons were taken interleaved.

Where the time went, before:

1. **Every edit built the whole house again in the worker, and the ground was 85 % of that.** The sloped ground clipped each of its cells against every hole whose bounding box the cell lay in, and each clip swept all corners of the hole. A large lake's box covers most of the plot. 3.2 to 3.5 s of a 3.8 s build (Bun, wall time with little load).
2. **The plan waited for the 3D model.** It is drawn from `ed.house`, which was only set when the model of the edit was built: seconds for a picture that takes 5 ms to draw (#772).
3. **In 3D a drag built the whole house for every step**: 2.2 to 2.6 s a step for the deck (#777).
4. **The House tab read every old alternative again after every edit**: two full reads of a house file per alternative, on the page's own thread. With several alternatives the page stood still for about a second after a wall was deleted, since a delete clears the selection and the House tab is what shows then (#776).
5. **One changed wall sent its whole floor**: the floor root holds the ground and every tree, and the page made all of it into three.js objects again, laid the surroundings' apron again (about 180 ms) and batched the trees again.
6. `ed.raw` walked the whole file every time: 50 times for one draw of the House tab, 200 for a deleted wall.
7. The build started 80 ms after the edit; the panel was drawn up to four times for one delete; the terrain's controls were written out as text for each façade's plinth and each tree's foot to look the solved ground up.

Did the newest features make it slower? Yes, three of them: the surroundings' apron (5), the houses being tried in the House tab (4) and the sloped ground with a lake (1, older, but only slow with a large water outline). Whole walls on open, Show and Studies cost nothing measurable per edit: opening Show, Search or Studies takes 6 to 35 ms.

## What was done

| Cause | Change | Where |
|---|---|---|
| 1 | The sweep looks only at the levels the kept area spans and the edges that reach them; a cell wholly inside a hole is skipped. The pieces are the same number for number. | `src/geom/site-shape.ts`, `terrain-mesh.ts`; `test/slabs-minus.test.ts` holds it against the old sweep |
| 1 | The ground's mesh is kept per solved grid, plot, holes, level and material; what is draped on the ground (lawns, paths, the lake) is kept per flat mesh. An edit that changes none of them takes the last build's. | `terrain-mesh.ts` `terrainGroundKept`, `terrain-drape.ts` `drapeKept` |
| 7 | A build pins its site: the solved ground is looked up once. | `terrain.ts` `pinTerrain`, `src/build.ts` |
| 2 | After a change the plan is drawn at once from the document itself, the way a drag is shown; it gives way when the model is there. `ed.house` and `ed.ready` still mean the house whose model is on screen. | `src/app/editor.ts` (`early`) |
| 5, 3 | The worker keeps each root's children by hash and sends a changed root as a patch; the page keeps the objects that did not change. The apron and the tree batch stand when their objects are the same. | `src/app/wire.ts`, `build-worker.ts`, `model.ts`, `viewport.ts` `patchRoot`, `nature.ts`, `tree-batch.ts` |
| 5 | The apron compares only the plate that carries the plot, the water and the lawns, and when it is laid again (a deck moved: the lawn is cut round it) it asks only the triangles at the plot's rim: about 100 ms a time before. The apron is the same vertex for vertex. | `nature.ts` |
| 5 | The 3D pane beside the plan copies a root again when its objects changed. | `split-companion.ts` |
| 4 | An alternative's buildings are read once; after an edit only the house's own building names are compared. | `src/app/tryout-panel.ts` |
| 6 | `ed.raw` is read once per state of the file and frozen, because it is shared. Code that wants to change it takes `structuredClone(ed.raw)` or `doc.raw()`. | `editor.ts` |
| 7 | The build starts at once (it waits 80 ms only while another runs); a build that was not shown is forgotten root by root; the panel is drawn once for a change that also moves the selection; Delete asks on a clone, not a parsed copy. | `editor.ts`, `panel.ts`, `selection-actions.ts` |

Not changed: `HouseDocument.toString()` and its check against a full parse. Every text that goes to undo, a draft or a file is checked exactly as before (about 15 to 20 ms per edit on the large house).

## Numbers

Milliseconds, `bun run perf`, before (main c63fa47f1, with the railings of #762 and #764 and the ceiling heights of #775) and after (this work on that main), taken in the same minutes with a load average of 5 to 11. **held** is how long the page did not answer, **seen** the first frame that shows the change, **done** everything at rest. One run each, so read them to the nearest 50 ms.

The large house (the copy), served as `bun run dev` serves it, 3D, a floor above ground:

| Action | Before: held / seen | After: held / seen |
|---|---|---|
| Move a deck, a step (#777) | 1830 (worst 2149) | 230 (worst 284) |
| Move a wall, a step | 1655 (worst 1844) | 259 (worst 300) |
| Delete a wall (#776) | 369 / 1769 | 88 / 270 |
| Type a wall thickness | 264 / 1472 | 33 / 187 |
| Undo | 270 / 1536 | 40 to 56 / 203 to 271 |
| Open the house | 4400 to 6700 | 2700 to 3600 |

The same house, in the plan:

| Action | Before: held / seen / done | After: held / seen / done |
|---|---|---|
| Delete a wall (#772) | 450 / 1868 / 1868 | 167 to 194 / 182 to 214 / 588 to 649 |
| Type a wall thickness | 320 / 2068 / 2068 | 29 to 48 / 38 to 73 / 293 to 506 |
| Undo | 290 to 334 / 1690 to 1837 | 66 to 93 / 88 to 108 / 326 to 444 |
| Move a deck, a step | 28 | 34 |
| Move a deck, release to done | about 1540 | about 390 |

The made-up house (`bun run perf --synthetic`):

| Action | Before: held / seen | After: held / seen |
|---|---|---|
| 3D: move a deck, a step | 1064 (worst 1130) | 353 (worst 383) |
| 3D: delete a wall | 223 / 1048 | 163 / 570 |
| 3D: type a wall thickness | 52 / 854 | 35 / 408 |
| Plan: delete a wall | 220 / 957 | 161 / 175 |
| Plan: type a wall thickness | 49 / 795 | 45 / 57 |

examples/hillside-house, 3D, typing a wall thickness: 48 / 433 before, 38 / 173 after.

On a busier machine everything stretches: with a load average over 100 the same delete took 4 to 5 s before, which is what "several seconds" was.

One build of the whole house, CPU ms in Bun, on the commit this work started from (766446b16); `first` is what opening pays, `repeated` what an edit pays:

| House | Before: first / repeated | After: first / repeated |
|---|---|---|
| The large house | 7532 / 5768 | 2037 / 202 |
| The made-up house | 2933 / 1333 | 1560 / 233 |
| examples/hillside-house | 1540 / 491 | 1791 / 174 |

What an edit sends to the page (the made-up house of the guard, about 190 objects): delete an inner wall 12, move a deck 1, move furniture 1, paint a room 1; the whole floor before.

**Against the goals.** Plan: typing a size, undo and a drag meet them (seen in 40 to 110 ms, a drag step in 21 to 34 ms); deleting a wall is seen in about 200 ms, at the limit, because the Delete key holds the page for 160 to 190 ms (the side panel drawn three times, #786). 3D does not meet them yet: an edit is seen in 190 to 270 ms on the large house (400 to 570 ms on the made-up one) and a drag step takes 230 to 350 ms, because each still waits for one build of the whole house in the worker (#784, #785). Nothing holds the page for more than about 200 ms.

**What the newest features cost.** Three railings on the made-up house's decks and one `railing: true`: a build 50 to 170 ms longer on main, 5 to 30 ms with this work; no difference that could be measured in reading the house (6 to 12 ms either way). A railing on a stair was not measured (#779, #789). After #774 and #775 the Delete key holds the page about 80 ms longer than before them, with and without this work: the House tab's draw went from about 14 to about 25 ms (walls against other floors, this house's sources, the confidence report) and is made three times.

## The guard

- `bun test test/perf-work.test.ts`: on a made-up house, how many objects an edit sends (delete an inner wall 12 of about 190, move a deck or a piece of furniture 1, paint a room 1), that the ground and the draped garden are not made again, and that the page patched edit by edit equals a full build after each edit and after undoing all of them.
- `bun run test:perf-guard` (browser): one build per edit, the plan at once and never the old plan again, the ground the same three.js object after a wall is deleted, no listener, object or geometry left behind by a series of edits and undos.
- `bun test test/slabs-minus.test.ts` (`SLABS_FUZZ=60` for a long run) and `test/app-build-state.test.ts` for the two quick paths themselves.

When one of them fails after a change: something is rebuilt or sent again per edit that was not before. Fix that rather than raise the number.

## What is left, by gain

Where a repeated build of the large house spends its time now (CPU profile in Bun): the garden's trees and bushes built again 23 %, copying meshes into their parents (`Mesh.add`) 24 %, the floors 11 %, lawns and paths copied from the kept drape 11 %, the earth round the basement 7 %.

| What | Gain | Effort | Task |
|---|---|---|---|
| Keep what a build made per tree, bush and floor, and build only what changed. A floor's key must hold its height, its level and the level of the floor above (#775). | The 3D edit from about 250 ms to under 100 ms; a 3D drag step likewise | Medium to large; the guard in `test/perf-work.test.ts` already holds any such cache against a build from nothing | #784 |
| A 3D drag moves the dragged object's own three.js node with the pointer and builds at rest. On a slope the thing keeps its old height and posts until the build comes. | A 3D drag step from about 250 ms to a frame | Medium | #785 (owner's call on looks) |
| The side panel is drawn three times when a wall is deleted (20 to 60 ms each) | 40 to 100 ms off the time the page is held | Small | #786 |
| Opening: 2.5 to 4 s for the large house, of which the first build is 0.6 to 0.8 s. The rest is not broken down. | Unknown | Small to measure | #787 |
| First visit to the online editor: what is fetched when, which chunks could wait | Unknown | Small to measure | #788 |
| Measure again after the railings | Keeps #777 honest | Small | #789 |
| A page error when a house opens in the dev server (`contains` on a non-node), before and after this work | None for speed | Small | #790 |

Left alone on purpose: the check of the held file against a full parse in every edit (15 to 20 ms). It is what guarantees that no text is saved that does not read back as the house; a cheaper check would be a different promise.

## Not measured

- Opening the online editor for the first time (what is fetched when). Every `chunk-*.js` counts as shell and is fetched on the first visit; only `library/` and `pdfjs/` load later. `tools/site.ts` was being changed in another branch, so this is a task, not a change here.
- Phones and slow tablets; a real GPU (headless Chrome draws with software here, so orbit frame times say little: see rendering-profiles.md for those).
- A railing on a stair, and hand-edited ramps and pads (#771), on a house that has them (#789). The comparison with 598153b (before the surroundings and the houses being tried) was not run: what those two cost was found from profiles instead.
- On the large house the surroundings log two three.js warnings about a geometry with NaN positions when it opens in 3D, before and after this work. Not looked into.
