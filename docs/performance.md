# Speed of the editor

What a person waits for in Studio, where that time goes, what was done about it (December 2026: #772, #776, #777, then #784, #786, #789, #824, #834) and what is left. The 3D picture's own quality and frame budgets are in [rendering-profiles.md](rendering-profiles.md).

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
| build (in the worker), build (waited) | `build()` in the worker with the sending of what changed, and the wait for it seen from the page |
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

## Build only what changed (#784)

After the first round every 3D edit and every step of a 3D drag still waited for one build of the whole house in the worker: 300 to 340 ms on the made-up house. A CPU profile of such a build: the garden's trees and bushes 65 %, reading and hashing every vertex to find what to send 13 %, the garden's features and the ground 9 %, the floors 7 %.

The editor's worker now gives every build of one house the same `BuildKeep` (`src/geom/keep.ts`, `BuildOptions.keep`), and a build takes from it what an earlier build made when **everything that part is made from is the same value for value**:

| Part | Made from (and compared by) | Where |
|---|---|---|
| A piece of furniture, a device, a garden tree or bush | the item, its floor's level, the height it stands at (the ground under a garden thing), whether it is in the garden | `buildThingKept`, `src/geom/furniture.ts` |
| A garden feature (deck, lawn, path, water ...) | the feature, how many of its kind came before it, the grade, the plot, the solved ground; held at a floor's level, or a lawn: every floor's id, level, building and place, outer walls and rooms' outlines; a lawn: every feature, the flat garden things and the ramps | `FeatureKeep`, `src/geom/kept-parts.ts` |
| A floor's shell (walls, openings, rooms, stairs with their railings, ceiling) | the floor as normalize left it, without its furniture, devices and lamps; its options (where the façade ends, which follows the floor above; whether it is the base floor; door sizes from the viewer); the opening styles, the language, the grade, the solved ground its plinth runs down to; under a roof: the roofs and every floor's id, level and building | `buildFloorKept`, `kept-parts.ts` |
| A lamp | the lamp without its place in the file, its name, its floor's id, level and head height, the grade | `buildLampKept`, `kept-parts.ts` |
| The roofs, all together | the roofs, the grade, every floor's id, level, height, façade, building and place, each floor's outer outline | `buildRoofsKept`, `kept-parts.ts` |
| The sloped ground | the solved grid, the plot, the holes, its level, its material | `terrainGroundHeld`, `terrain-mesh.ts` |
| Everything | the house's materials, defaults and models, whether the build is lenient, where files are read from: when one of them is another, everything kept is dropped | `BuildKeep.begin`, `src/build.ts` |

Why no stale picture can come of it:

- **The inputs are compared, not listed by name.** A kept result is stored with a copy of its inputs and taken only when the inputs now are the same in every part (`same`: numbers bit for bit, 0 is not -0, keys in their order; anything that is not plain data is never the same).
- **A part is built from those inputs alone.** A thing, a feature or a floor is made from a house that holds only what is compared (the rest is not there to read; the ground of the whole site is pinned to that part with `pinView`). A builder that comes to depend on something else gives a wrong model in every build with a keep, also the first one, where the guard below sees it, instead of a picture that goes stale after some edit. If such a build throws, the part is made from the whole house and not kept.
- **Railings are left alone.** A railing of its own and a deck with a railing are made in every build from the whole house: that code is changing and reads what it needs. A stair's railing is built with its floor, from the floor's own data.
- **A kept mesh is never changed.** It is marked (`Mesh.held`); code that adds to it is stopped before it does, everything kept is dropped, and that build is made from nothing. Every build gets nodes of its own round the kept meshes, since a build names and marks its nodes.
- **The guard compares.** `test/perf-work.test.ts` makes every kind of edit (walls, openings, stairs, roofs, devices, lamps, furniture, materials, heights and levels, a moved and turned building, trees moved, resized and changed in kind, railings on decks and stairs, features, the terrain, the grade, the defaults, undo) and after each one holds the page's model, as patched from what was sent, against a build with nothing kept; twin.json and building.json too. `KEEP_FUZZ=250` runs 250 random edits on the made-up house and on each of the three examples.

Also: `wireRoots` hashes a mesh once (a kept mesh is the same object in the next build, so it is neither copied into arrays nor read again unless its object is sent); `Mesh.add` copies without a list per triangle (the same numbers bit for bit); the editor's own build leaves out twin.json and building.json (`modelOnly`: the build id reads the whole house and the headroom every stair, and the editor shows neither).

**Memory.** What is kept is what the last three builds used, and the three grounds used last, so a drag leaves nothing behind and undo finds its parts. It is bounded by triangles (`BuildKeep.limit`, 1.5 million; a kept triangle is about 200 bytes in the worker): the made-up house holds half a million, about 107 MB, the examples 16 to 51 MB. What does not fit is made in every build. Another house, or the house's files from another place: a new, empty keep. Exports, Live's pair and the command line pass no keep: they build everything, as before.

**The side panel (#786).** The Delete key drew the panel three times: for the change, for the cleared selection and for the rooms that follow the wall. `Editor.allAtOnce` holds the panel's draw until all three are made: one draw, and the panel is right when the key's handler returns. The report of how many sizes are checked and the walls against the floor above and below are worked out once per state of the house (`src/app/per-state.ts`), not in every draw.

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

### After #784, #786 and #789

Milliseconds, `bun run perf`, before (main 660cccadd) and after, taken one after the other with a load average of 3.5 to 5; two runs each, the range given. The made-up house has railings now (#789: one deck with `railing: true`, two railings of their own on decks, one on a stair), in both columns. **build** is 'build (in the worker)' for one edit or one step.

The made-up house (`bun run perf --synthetic --view floor`), 3D:

| Action | Before: build / a step or held / seen | After: build / a step or held / seen |
|---|---|---|
| Move a deck with a railing, a step | 313 to 340 / 353 to 382 | 10 to 11 / 50 to 52 |
| Move a piece of furniture, a step | 318 to 326 / 357 to 368 | 9 to 10 / 50 to 52 |
| Move a wall, a step | 320 to 336 / 361 to 377 | 16 to 18 / 53 to 60 |
| Delete a wall between two rooms with the Delete key, as the first edit after opening | 375 to 385 / 164 to 165 / 553 to 570 | 71 to 75 / 134 to 137 / 219 to 237 |
| Type a wall thickness | 298 to 332 / 36 to 45 / 357 to 385 | 15 to 16 / 34 to 40 / 69 |

The same house in the plan (the plan never waited for the build; **done** is when the 3D model is there too):

| Action | Before: held / seen / done | After: held / seen / done |
|---|---|---|
| Delete a wall between two rooms with the Delete key, as the first edit after opening | 162 to 166 / 178 to 182 / 585 | 128 to 129 / 143 to 144 / 218 to 221 |
| Type a wall thickness | 36 / 49 / 391 | 36 to 47 / 47 to 58 / 73 to 87 |
| Move a deck, release to done | about 350 | about 25 |

examples/hillside-house, 3D:

| Action | Before: build / a step or held / seen | After: build / a step or held / seen |
|---|---|---|
| Move a deck, a step | 118 / 157 | 15 / 47 to 50 |
| Move a wall, a step | 120 / 157 | 17 to 19 / 51 to 54 |
| Delete a wall | 130 / 60 / 202 | 17 / 46 to 48 / 80 to 86 |
| Type a wall thickness | 117 / 33 / 169 | 16 to 17 / 25 to 30 / 55 to 73 |

The Delete key is the slowest edit left. It is two changes in one undo step (the wall goes, then the two rooms become one), and here it is the first edit after opening, when the worker's code for a floor has run only once: the same floor is built in 16 ms once it has been built a few times (the wall thickness above, typed after the drags). The page is held 130 ms, 165 before: the side panel is drawn once for the key, not three times (the count in the table's run is one more: the wall is selected first).

A drag step reads 50 ms because the measuring counts whole frames, and a step is three of them: the frame that tries the change on a copy of the file (about 11 ms on the page: the copy 5, reading the house 4), the build in the worker (10 ms) with the house sent there and the objects sent back, and the frame that shows it. The page is idle for more than half of a step.

One build with the sending of what changed, ms in Bun, the quickest of six (load average 3.5); `first` is what opening pays:

| House | Before: first / an edit | After: first / nothing changed / furniture / a deck / a wall |
|---|---|---|
| The made-up house | 590 to 690 / 171 to 181 | 590 to 600 / 5 / 6 / 7 to 8 / 13 |
| examples/small-villa | 150 to 190 / 78 to 87 | 100 / 7 |
| examples/bungalow | 145 / 39 to 46 | 43 / 6 |
| examples/hillside-house | 600 to 800 / 60 to 77 | 355 / 8 |

**The railings (#789).** On the made-up house, with and without its four railings, taken in turn: reading the house (`doc.house()`) 1.6 to 2.5 ms either way; a build with nothing kept 162 to 164 ms without and 166 to 167 ms with them; a step of a deck drag with what is kept 3.3 ms without and 5.5 to 5.8 ms with (the deck with its railing and the two railings of their own are made every time); a moved stair 10 ms without and 13.5 ms with its railing, 5 and 7 objects sent. Nothing grew that needs a change in the railing code.

**Against the goals.** Met on the made-up house and the examples but for the first Delete: an edit is seen in 50 to 100 ms in the plan and in 3D and holds the page 25 to 65 ms; a wall deleted between two rooms as the first edit after opening is seen in 145 ms in the plan and 220 to 240 ms in 3D, and holds the page 130 ms. A drag keeps up in the plan (24 to 32 ms a step) and takes three frames a step in 3D (50 ms), of which the work is about 20 ms: see #785 for the rest. The large private house was not measured in this round (see Not measured).

**What the newest features cost.** Three railings on the made-up house's decks and one `railing: true`: a build 50 to 170 ms longer on main, 5 to 30 ms with this work; no difference that could be measured in reading the house (6 to 12 ms either way). A railing on a stair was not measured (#779, #789). After #774 and #775 the Delete key holds the page about 80 ms longer than before them, with and without this work: the House tab's draw went from about 14 to about 25 ms (walls against other floors, this house's sources, the confidence report) and is made three times.

## Moving and deleting things in a large garden (#824)

Moving and deleting things was slow in a house with a large, sloped garden. The counts below are from the made-up house and the guard; a house with more ground and more plants gains more.

What cost the time, largest first:

1. **3D, a plant moved.** The plants are drawn as one mesh per material. When any plant moved (each pointer move of a drag with the mouse, each edit) all of them were merged again and the batch's materials were let go. The last material that uses a shader program takes the program with it, so the programs were compiled again on the next frame: three programs on every pointer move. Now the batch keeps its materials for as long as a plant uses them, writes only the moved plant's corners into the mesh that is there, and when the plants are laid out again (one deleted, added, hidden) copies every plant that stands as it stood.
2. **The tool's preview and the selection strokes** let their replaced materials go at once: one more program compiled on every pointer move. They are let go after the next frame now, when the new preview has taken the program over.
3. **The surroundings round the plot** were laid again, with new materials (two more programs), whenever a lawn or the ground was sent again: a lawn cut round a deck being dragged, on every step. The apron that would be the same corners and colours now stays, and the lake is not walked again for it.
4. **A terrace or deck held at a level and sunk in the slope**, moved or deleted, cut the whole ground again: every cell against every hole. Now only the cells under the hole's old and new place are cut; the others are copied from the ground before.
5. **Delete** read the whole file from its text for its dry run, and then the check of the held file read the same text once in the dry run and once in the edit. The dry run now works on a copy of the document, and the same text is checked once.
6. **Reading the house** after every step compared all contour lines pairwise and walked every number for `installs:`. The terrain read is remembered by its content (the last four), and the walk skips numbers and words.

Plants dragged with the mouse compile one shader program for the whole drag, where the code before could compile three on every pointer move. It did not always do so, and why was not found.

The guard (`bun run test:perf-guard`) now also moves and deletes a tree on the made-up house in 3D and counts: only the moved tree worked out again, the others copied, the same materials, no program compiled. `test/ground-cells.test.ts` holds the ground with reused cells against a ground cut from nothing, number for number, over random holes (`GROUND_FUZZ=400` for a long run). `test/tree-batch.test.ts` and `test/nature-apron-stands.test.ts` do the same for the plants and the apron. `tools/perf.ts` has the actions used above (`move a garden tree`, `delete a garden tree`, `delete a deck`, `drag a garden tree with the mouse`, which also names the materials whose programs were compiled).

Left:

- A deck moved on a lawn still costs the most of a step: the lawn is cut and draped again in the worker, then sent and shown, and the apron's edge is worked out before it is found to be the same. Cutting only the part of the lawn near the deck would take most of it.
- One outdoor thing deleted sends every one after it again, because each carries its place in the file. A patch that only renames them would save that.
- An edit by commands reads the file as data five or six times and reads the house again each time (twice for a tool's commit).
- Each step of a drag copies the document and reads the house from it.
- The mouse drag in the plan was not measured: the script found nothing to pick there.

## Delete between two rooms (#834)

1. **Delete on a wall between two rooms is one edit.** The wall's removal and the room that follows are made in the same `Editor.edit` (its `then`): one check of the held file against a full parse, one change told, one undo step. The rules run after each half as before. When the second half is refused, the wall is deleted alone and the rooms are asked about afterwards, as before. `test/delete-rooms.test.ts` holds the result against the two edits: text, undo, words, selection (`DELETE_ALL=1`: every wall of four houses, singly and in pairs).
2. **Lamps and roofs are kept** between builds (the table above). **The earth round a basement is not**: it takes 1 to 2 ms, it reads every floor's outline, the ramps, the holes and the ground, and any moved outer wall changes them.
3. **A garden tree with `r: 0`, or a spruce with `h: 0`, had NaN positions or normals** (a division by its size), one cause of three.js' warnings about them. Fixed in `src/geom/tree-shapes.ts`.

The made-up house, a wall between two rooms deleted as the first edit after opening (median of four runs of each in turns, load 3):

| | Before | After |
|---|---|---|
| Seen in the plan | 185 ms | 149 ms |
| Seen in 3D | 218 ms | 183 ms |
| The key holds the page, plan | 170 ms | 133 ms |
| The key holds the page, 3D | 154 ms | 124 ms |

**Tried and taken out: warming the worker up.** The worker built small pieces of the house's floors while nothing went on after opening, so that the first edit would not meet code the browser had not compiled. The first edit's build came down from 46 to 44 ms in the plan and from 46 to 42 ms in 3D, which is within what two runs differ, so the code did not stay.

## Houses being tried, and Detail while editing (#837)

On a plot where several houses are tried (Designs), every edit held the page for about a second, in the plan and in 3D, while the House tab was open; a delete clears the selection and opens it. The list says how big each tried house is, and to know that each design was put on the whole house again after every edit: compose the text, check it, read the house, about 0.2 s a design. The size comes from the design's own text and the house's `defaults` alone, so it is kept by those (`sizeOf`, `tryout-panel.ts`). Actions that need to know exactly where a house stands still ask the composed house (`placeOf`). `test/tryout-size.test.ts` holds the two against each other and counts that an edit reads no design again. On the made-up houses, which have no designs, nothing changes.

**Detail** (Settings, 3D quality; `src/app/detail.ts`) is for the graphics chip, not for the edits: High as before, Medium with at most 1.25 pixels a point and a shadow map of half the side, Low with 1 pixel a point and no shadows. On an M2 at two pixels a point Low took a frame of a large plot to under half the time; the shadows alone are about half of the triangles. It is kept in the browser, hides nothing, and films, compared pictures and what is published are drawn in full. The plan itself costs the chip next to nothing: Detail matters in 3D.

## The guard

- `bun test test/perf-work.test.ts`: on a made-up house, how many objects an edit sends (delete an inner wall 12 of about 190, move a deck or a piece of furniture 1, paint a room 1), that the ground and the draped garden are not made again, and that the page patched edit by edit equals a full build after each edit and after undoing all of them. A change of only a tree's kind makes that one tree again and nothing else. Then the series of every kind of edit on a small made-up house and of random edits on two examples, each held against a build with nothing kept (`KEEP_FUZZ=250 bun test test/perf-work.test.ts -t series` for 250 random edits on four houses, `KEEP_SEED=n` for another series; about two minutes), and the comparison itself (`same`), the limit and the dropping.
- `bun run test:perf-guard` (browser): one build per edit, the plan at once and never the old plan again, for the Delete key on a wall between two rooms one edit, one build and one draw of the side panel; the ground the same three.js object after a wall is deleted, no listener, object or geometry left behind by a series of edits and undos.
- `bun test test/slabs-minus.test.ts` (`SLABS_FUZZ=60` for a long run) and `test/app-build-state.test.ts` for the two quick paths themselves.

When one of them fails after a change: something is rebuilt or sent again per edit that was not before. Fix that rather than raise the number. When the series fails it names the edit and the object that differs: a builder reads something its part of the house does not hold (add it to the part and to what is compared, in `kept-parts.ts` or `buildThingKept`, never only to one of them), or something changed a kept mesh.

## Opening

What happens between asking for the page and a house one can use, on this computer and over a line (#787, #788).

```
bun run perf --synthetic --open              # only the opening: when each thing was seen, the stages, long tasks, what was fetched
bun run perf <house> --open --app ../other-checkout
bun run perf:visit --line slow               # a first visit to the published site over a throttled line (slow, normal, none)
bun run perf:visit --line normal --again     # and the visit after it
bun run perf:visit --language sv             # in a Swedish browser
```

The moments are marks in `src/app/perf.ts` (`mark`; `studio.perf.read().marks`): scripts read, editor ready, house file here, build asked for, house read, panels drawn, built, model shown. The throttled line is a server that sends slowly (`tools/perf-visit.ts`), so what the service worker fetches is slowed and counted too.

**What was in the way.**

1. The house was sent to the build worker only after the panels had been drawn from it, 0.25 to 0.3 s for the made-up house. Most of that is solving the sloped ground for the House tab.
2. The worker asks the page for each model file, and a page busy drawing the panel does not answer. The files were also asked for one after another as the build came to them.
3. The worker's own script was fetched when the first build was asked for.
4. `api/features` was asked for about 15 times, once by each panel that wants to know what the server offers.
5. Online, a browser version of `node:crypto` came along with the editor for one hash in the publishing code, and the Live view's code came with the plan.
6. Online, the service worker fetched everything kept for offline use on the same line as the house being opened.

**What was done.**

| Cause | Change | Where |
|---|---|---|
| 1 | A house just opened goes to the worker before the panels are drawn from it. | `editor.ts` `buildAtOnce` |
| 2 | Its model files are asked for ahead, together. The panel is empty until the worker has them (often most of the build, at most 1 s, `PANELS_WAIT`), then it is drawn while the worker builds on. | `models-ahead.ts`, `model.ts` `onHanded`, `editor.ts` `soon`, `panel.ts` |
| 3 | The worker is started with the editor. | `model.ts` `warm` |
| 4 | One answer is shared for 5 s. The agent panel still asks for itself. | `hosted.ts` |
| 5 | The part of the publishing code that the editor needs is a file without the hash. The Live view's code is fetched when a Live view is opened. | `publish-compare.ts`, `render-viewer.ts` |
| – | The Swedish texts are a file of their own (#910), see below. | `lang/pack.ts`, `start.ts`, `first-scripts.ts` |
| 6 | On a first visit the service worker is registered when the house is on the screen, or 20 s after the page has loaded. See [offline-site.md](offline-site.md). | `site-app.ts` |

**Numbers.** Milliseconds from asking for the page to the house on the screen, `bun run perf <house> --open`, before (ba0aba872) and after, the quickest of three runs taken in turns, load average 4 to 7. The scripts are not minified here.

| House | Plan: before / after | 3D: before / after |
|---|---|---|
| The made-up house | 1706 / 1351 | 1531 / 1161 |
| examples/hillside-house | 1433 / 1220 | 1296 / 1120 |
| examples/small-villa | 892 / 768 | 771 / 597 |

The price: the side panel is empty for longer. On the made-up house it is now filled at about 0.9 to 1.05 s, on hillside-house at about 1.05 to 1.15 s, just before the house; earlier it was filled at about 0.75 s and the house came last.

A first visit to the published site with examples/small-villa, one run on the slow line and the quicker of two on the normal one:

| | Before | After |
|---|---|---|
| Slow line (1.6 Mbit/s, 150 ms): editor / house | 15.0 / 15.9 s | 10.9 / 12.7 s |
| Slow line: works offline | 16.2 s | 17.1 s |
| Normal line (20 Mbit/s, 40 ms): editor / house | 1.39 / 2.18 s | 1.13 / 1.73 s |
| Normal line: works offline | 2.33 s | 2.84 s |
| Fetched before the house is there (slow line) | 95 files, 2894 kB | 57 files, 2200 kB |
| The whole visit | 100 files, 2912 kB | 103 files, 2745 kB |
| Scripts before the first picture | 6 files, 6.82 MB (2.28 MB compressed) | 6 files, 5.90 MB (2.00 MB compressed) |
| The next visit, normal line: house | 0.73 s | 0.55 s |

**The Swedish texts (#910).** `src/app/lang/sv.ts` is 605 kB, about 195 kB compressed. It is a file of its own:

- In English nobody fetches it before the house is on the screen. The first search typed in the editor (furniture, materials, the House tab's filter, Ctrl/⌘+K), Replace with, a drawing in Swedish and Share a view fetch it, because names are known in both languages. A search says "Searching…" until it is there, rather than finding nothing, and is then made again.
- In Swedish it is asked for together with the editor's scripts: `first-scripts.ts` names both in `index.html` after a build (the published site, `build:app`, Home Assistant's panel). Until the page is translated only its frame and the name show, so English is never shown first.
- The service worker keeps it on the first visit with the rest of the editor, in either language, after the house is on the screen. So both languages, and search in both, work offline from the first visit.
- When it cannot be fetched, the editor opens in English.

A first visit with examples/small-villa, before (0fa81a2c6) and after, the middle of three runs each, load average 2 to 5. "Texts" is when the page can first be read; before, a Swedish visitor read English until the editor was there.

| | Texts: before / after | Editor: before / after | House: before / after |
|---|---|---|---|
| English, slow line | 1.49 / 1.49 s | 12.40 / 11.31 s | 14.13 / 13.05 s |
| Swedish, slow line | (English) / 5.77 s | 12.40 / 12.29 s | 14.15 / 14.03 s |
| English, normal line | 0.19 / 0.19 s | 1.26 / 1.17 s | 1.82 / 1.75 s |
| Swedish, normal line | (English) / 0.60 s | 1.26 / 1.24 s | 1.84 / 1.82 s |

Before the house is there an English visitor fetches 2268 kB (2482 before), a Swedish one 2460 kB. The scripts before the first picture were then 10 files, 1.99 MiB compressed. The measuring server speaks HTTP/1.1, where Chrome has six connections: the Swedish texts wait for a free one there (asked for at 1.49 s on the slow line, the others at 0.2 s). HTTP/2 has no such limit; that was not measured.

**Live comes later (#985).** Live with its panels, Home Assistant's states and control, the automation drafts and the walk round to link things are files of their own. Live is fetched 1.5 s after the house is on the screen, when the browser has nothing to do, or as soon as the pointer or the keyboard comes to Live's or Walk's button (`src/app/render-open.ts`). A press before that waits for it: the button is pressed in at once, "Opening…" stands over the view after 0.2 s, and Escape, another press or another view takes it back. When it cannot be fetched a message says so, and the next press tries again. What the editor needs of it from the start stays out of those files: `ha-availability.ts`, `walk-place.ts`, `automation-start.ts`, `automation-refs.ts`. One import of `render-live.ts`, `automation-draft.ts` or `walk-mode.ts` from code that opens with the house brings it all back; `test/offline-site.test.ts` looks for that.

**The viewer's second copy (#989).** The offline copy holds the 3D viewer twice: in the editor's files, and in the one file a shared page is made of (`api/share-page`; `view.html` uses the same file). The second is now kept packed: 1.08 MB became 0.32, and the whole offline copy went from 9.98 to 9.22 MB. What a first visit fetches before the house is on the screen is the same: 10 files, 2.10 MB compressed. One copy for both was tried by building the shared page together with the editor, and left: the editor would start with 4 more files, somebody who opens a shared link would fetch 0.66 MB instead of 0.32, and each downloaded page would be 0.9 MB larger, because files are shared whole and the viewer's bring the house builder's along.

**The chat, the measuring session and Paint come when they are used.** The chat with its proposals (63 kB before compression) is fetched only where the server says it has an agent, so never on the public site; the measuring session (22) with its menu line; Paint's panel, its command and its list of parts with the tool, or right after the house is on the screen for Properties' Colours. The house schema is published without its explanations (81 kB, read only by people) and the library's list and the furniture pictures' list without the fields the editor never reads (`tools/site.ts`); the files themselves are whole. The first scripts went from 2.093 to 2.05 MiB, the offline copy from 9.43 to 9.34.

**The guard.** All of it counts, nothing is timed. `bun run test:perf-guard`: opening builds a house once, the build is asked for before the panels are drawn, the panel is drawn at most three times, at most 12 requests, nothing asked for twice. `bun run test:offline`: at most 65 requests before the house of a first visit is there, and none of them for what is only kept for later. `test/offline-site.test.ts`: the scripts before the first picture are at most 10 files and 2.1 MiB compressed (2.05 now), and none of them holds the Swedish texts. `test/open-work.test.ts`: the files asked for ahead are those the build reads.

**Left.**

- What else only a click needs, but is imported by code that is not: importing heights (11), the maps for aligning and placing (46), the feasibility layouts (26), sections (25). Each needs its opening made to wait for the file. The house schema (72) is read by every check of a house.
- With `?view=plan` the plan waits for the model, because its framing comes from the built house. Drawn earlier, it could jump when the model arrives.
- The page holds still for about 0.2 s when the first 3D picture is drawn: the graphics programs are compiled then.
- Over a slow line nearly all the wait is the main script. Splitting it further is the only thing left that would help much there.

## Everyday edits on the page's own path, without drawing (#943)

What `Editor.edit` and a drag step (`tryOut`: a copy of the file, the commands, the rules, the house read) take with no model built and nothing drawn: median and worst of 25, in ms, on the 18-line fixture, the small-villa example (459 lines) and the made-up house of `test/perf-house.ts`. Load 4 to 5 on the shared machine.

| | fixture | small-villa | made-up |
| --- | --- | --- | --- |
| move furniture | 0.4 / 0.8 | 6.9 / 10 | 9.1 / 12 |
| move a wall | 0.7 / 1.0 | 9.1 / 11 | 14.6 / 17 (was 58 / 126) |
| move a door | | 8.1 / 11 | 11.1 / 13 |
| add a window | 0.4 / 0.6 | | 11.2 / 16 |
| rename a room | 0.3 / 1.8 | 11.5 / 14 | 15.0 / 22 |
| cut a wall | 0.3 / 0.6 | 41 / 46 | 34 / 39 |
| add a wall | 0.4 / 3.2 | 7.5 / 9 | 10.6 / 14 |
| delete a wall | 0.1 / 0.4 | 6.1 / 8 | 8.7 / 10 |
| undo, redo | 0.2 / 1.5 | 6 / 9.5 | 6.9 / 10 |
| a step of a wall drag | 0.7 / 2.4 | 9.6 / 12 (was 11.4 / 16) | 22 / 24 (was 48 / 53) |
| a step of a furniture drag | 0.2 / 1.5 | 5.9 / 8 | 7.9 / 9 |
| load | 0.2 / 0.3 | 7.4 / 9 | 8.6 / 10 |

One edit costs about as many full reads of the file as it makes changes the document cannot patch into its parsed file, plus the one check at the end (`HouseDocument.check`, left on purpose): a read is 5 to 8 ms on these houses. A wall moved with a room that follows it and is no rectangle afterwards wrote the room's `points` and took out its `rects`, and taking an entry out of a `{...}` on one line was read in full, each time with a check before it: two to five reads on every step of the drag. That removal is patched now (`document-entries.ts` `removeFlow`; `test/document-entries.test.ts` holds it against a full parse, also with random files).

What is left there: a wall cut is the slowest everyday edit (35 to 45 ms: the new wall, its id and each opening moved are changes of their own, three to four reads), and `wall.split-joints` on a whole floor reads the file about 17 times. Neither is felt as one click; a patched move of an entry between lists would take both down.

## What is left, by gain

Where a build after an edit spends its time now (the made-up house, CPU profile in Bun, 5 to 13 ms): the floor that changed, the earth round the basement, the holes of the ground worked out again to compare them, and for a moved deck the lawns (each is cut round every deck, so all are made again).

| What | Gain | Effort | Task |
|---|---|---|---|
| The first build of a floor after opening takes about 45 ms where later ones take 35 (the worker's code is not warm yet). Warming it up beforehand gave 2 to 4 ms (#834) | About 10 ms off the first edit | Unknown | none |
| A 3D drag step is three frames (50 ms) though its work is 20 ms: the change is tried in the next frame, built, and shown in the frame after. Trying it at once when no build is on its way, or moving the dragged object's own three.js node with the pointer, takes it to one or two. | A 3D drag step from 50 ms to 17 to 33 ms | Small to medium | #785 (owner's call on looks) |
| Each step of a drag copies the file to try the change on (5 ms) and reads the house again (4 ms) | 5 to 9 ms a step | Medium | none yet |
| A lawn is made again when any feature changes | A few ms a build on a house with many lawns | Small | none yet |
| A wall edit makes its whole floor again (7 ms on the made-up house's floor of 60 walls) | Little, unless floors grow much larger | Large (walls meet at corners) | none |
| What is kept takes memory in the worker: about 200 bytes a triangle, numbers as 8 bytes each. Typed arrays in `Mesh` would halve it. | Memory, not time | Large | none yet |

Left alone on purpose: the check of the held file against a full parse in every edit (15 to 20 ms). It is what guarantees that no text is saved that does not read back as the house; a cheaper check would be a different promise.

## Lamps with colours and effects (#964)

Measured with a script of its own (not in the repository) on the public small villa in the evening, all 15 lamps on, 1280 x 800 at one pixel per pixel, Apple M2, headless Chrome, 2026-12-29; two or three runs each, on a shared machine. The work of a frame without the drawing: 0.023 to 0.027 ms before and 0.022 to 0.030 ms after in draft, 0.026 to 0.031 before and 0.027 to 0.035 after in studio; with a colour loop on all 15 lamps 0.04 to 0.05 ms. A whole frame: 6.4 to 7.5 ms before and 6.6 to 7.3 after in draft; in studio 15 before and 15 to 21 after, which is the spread between runs of the same build (one run before gave 149). No shader is built anew (27 and 37 programs in each). At rest a house with an effect running draws 11 frames a second, as it does with a television on; without one it rests as before.

## Not measured

- Phones and slow tablets; a real GPU (headless Chrome draws with software here, so orbit frame times say little: see rendering-profiles.md for those).
- The large private house in the round of #784: only the made-up house and the examples were measured then. Its build after an edit should fall as theirs did (its time was in the same parts), but that is a guess until someone runs `bun run perf` on it.
- Hand-edited ramps and pads (#771) on a house that has them. The comparison with 598153b (before the surroundings and the houses being tried) was not run: what those two cost was found from profiles instead.
- On the large house the surroundings log two three.js warnings about a geometry with NaN positions when it opens in 3D, before and after this work. #834 looked for the cause with made-up data (doubled points, outlines without area, holes on an edge, neighbours without a height, terrain, walls and ramps): the surroundings and the neighbours never had a NaN, only garden trees without a size did. Whether those are what that house has is not known; the surroundings' own warnings were not reproduced.
