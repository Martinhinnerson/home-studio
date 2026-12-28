# A house editor people and agents can trust

Planning only. Everything described as a target or command below is proposed. See [assignable tasks](editor-tasks.md) and the [project rules](plan.md#rules-every-task-keeps).

## What should feel easy

A person traces a measured house, makes a room inside existing walls, places a cabinet at a known height, changes a dimension, checks the result in 3D and reopens the file tomorrow. An agent can do the same from a short list of coordinates and IDs. Either can take over from the other's saved work. Neither has to understand mesh names or rewrite the YAML.

Prioritize lost work and incorrect edits over faster drawing, then complete the workflows before adding polish. Keep YAML authoritative. Reuse HouseDocument, normalization, geometry and the existing worker. Preserve comments, order, custom fields, explicit IDs and HA bindings. Keep the existing GLB and twin contract. Avoid a second editable scene, a mandatory server or a format migration.

## Audit of the current code

These are source observations and reproduction recipes. Test them in a browser before declaring a regression fixed. The previous visual check of two examples did not exercise these interactions.

| Risk | Evidence and first check | Task |
|---|---|---|
| A cancelled save can look successful | files.ts returns null for both picker cancellation and download. main.ts clears dirty after either. Cancel Save As, then try closing. Also edit during a delayed write. | B01–B03 |
| Visible model and file can disagree | main.ts starts preview after 2.5 px but tests 5 px at release. MoveTool moves live objects and can return without restoring them. Drag 4 px, return to origin, press Escape or lose capture. | B05–B07 |
| A cancelled gesture can begin a wall | endPointer calls up(false), which WallTool routes to click. Cancel on an existing endpoint, then click elsewhere. | B05 |
| A hidden target can receive Delete | setFloor leaves the selection. validateSelection accepts an occupied array slot even if an earlier entry was removed. Select, switch floors or delete a sibling, then inspect the target. | B08–B09 |
| Build results can lag the document | editor.ts applies awaited roots without comparing document revisions. A failed build retains old geometry. Delay a worker, open another file and try picking. | B10–B11 |
| Plan is a top view of rendered geometry | viewport.ts uses the same scene. Test selecting a room under furniture and a door under an upper fixture. The metre grid ends two metres beyond model bounds, even at 5 cm snap. | G01–G06, P01–P06 |
| Room drawing lacks a revision workflow | RoomTool creates rectangles or outlines. addRoom checks point count and winding but does not check crossings there. Try a bow tie, then adjust one corner of an existing L-shaped room. | R01–R06 |
| Placement ignores user intent | panel.ts inserts at the whole model centre. itemSize in edits.ts can fall back to 0.5 × 0.5 m. Compare a default sofa ghost against its built footprint. Height controls depend on existing raw keys. | F01–F06 |
| XY movement may lose data | itemPlace reads two components. HouseDocument.moveItem replaces at with the supplied vector. Test supported three-component locations and point groups. | F03 |
| Floor creation assumes ordering | panel.ts takes the final array entry and adds a fixed 0.25 m gap. Try an unsorted house with a basement. | B12 |
| Agent work requires excessive context | CLI exposes check, build and convert. window.studio is a debugging hook. Derived item IDs in normalize.ts depend on names and duplicate order. | C01–C04, A01–A10 |

## Interaction decisions to test

- **One gesture, one owner.** Select click picks. Drag a selected movable item or an explicit handle to edit. Empty drag in the plan draws a selection square with a mouse (#773, a setting can make it navigate); elsewhere it navigates. Middle drag or Space-drag pans across tools. Secondary drag orbits in 3D. Wheel zooms at cursor. Pinch cancels any uncommitted edit first. Escape cancels the draft, then clears selection. Enter accepts valid input. A double click finishes once. Undo restores one committed action. Typing owns text and undo shortcuts. Expose shortcuts in tool hints.
- **Never edit an invisible target.** Context floors are read-only by default. Keep the current floor, selection and inspector synchronized. Switching view keeps a valid target and framing. Provide Fit floor, Fit selection and Home. Retain the last valid model on failure with an explicit stale indication and disable stale picking. Give the user a path to correct or undo the error.
- **Measured plan.** Use a shared 2D scene derived from normalized house data, in metres with north up. The browser and headless SVG use the same primitives, transforms, visibility and hit IDs. Display thickness, joins, opening gaps, door swings, windows, stairs, room fills, furniture footprints and legible dimensions. Labels avoid occlusion. Drafts, selection and guides are overlays. A grid follows the viewport. Keep visible spacing and snap step separately labelled. Off disables grid rounding. A free modifier disables all magnets. Show candidate type, coordinate and distance before commitment. Numeric input wins.
- **Rooms are explicit.** A room can span several wall bays or share an open space. Drawing a room never silently adds walls. Offer “Create from enclosure” as a preview. Use inside faces, bridge door openings on their host walls and report gaps or ambiguous islands. Moving walls previews affected rooms, with a choice to update matched edges or leave shapes independent. No automatic rewrite of unrelated rooms. Keep multi-rectangle label anchors, null floors, room keys and HA area IDs. Report geometric area in m² separately from HA area. Unsupported holes or disconnected outlines remain unchanged with an explanation.
- **Placement is deliberate.** Choose from a searchable catalogue, preview at the cursor, rotate, type dimensions or offsets and click once to place. Show local base elevation, physical height, resulting top and world elevation separately. Floor-relative zero and site grade are distinct. Map type-specific fields through adapters. Never treat lamp mounting height as furniture size. Explain missing model bounds. Furniture overlap can be intentional. Warn and allow override for rugs and stacked items. Reject invalid geometry.
- **Keep the UI approachable.** Put common fields in the inspector even when inherited, show the effective value and offer Reset to inherited. Preserve advanced raw editing. Use explicit units, accessible labels, keyboard alternatives and inline errors. No persistent mutation from hovering, browsing, measuring, switching modes or inspecting.

## A small interface for agents

Build a pure query and edit layer shared by the UI and CLI. Keep selection, camera, tool drafts and grid preferences outside the house. Reuse existing edit helpers behind typed commands. CLI first. Consider a browser bridge only after measuring the remaining handoff cost. No new network listener.

Illustrative session after implementation. The short revision and IDs stand for values returned by inspect. The CLI must accept JSON on stdin. The sample is a dry run unless the caller explicitly requests a write.

~~~sh
home-studio inspect house.yaml --floor ground --kind furniture --fields id,type,at,z --limit 8
home-studio edit house.yaml --expect r17 --dry-run <<'JSON'
[{"op":"move","id":"desk-1","at":[3.2,1.4]},{"op":"setBase","id":"desk-1","z":0.12}]
JSON
home-studio preview house.yaml --floor ground --focus desk-1 --view plan --out desk.svg
home-studio preview house.yaml --floor ground --focus desk-1 --view iso --fast --out desk.png
~~~

A dry run returns a diff and leaves previews of the file unchanged. Support previewing the proposed batch in memory before applying the same input with --write and the same expected revision.

1. **Ask for facts first.** Envelope includes schema version, revision of exact source bytes, units, result and truncation cursor. Default summary contains floor IDs, bounds, counts and issue counts. Query by ID, room, floor, bounding box, nearby distance or changed IDs. Return only requested fields, with stable order and bounded pages. Mark approximate bounds. Omit raw YAML, sensor details, full geometry and images unless requested. Target under 2 KiB for the example summary and 1 KiB for a two-item success receipt. Measure bytes and optional tokenizer counts separately.
2. **Target reliably.** Prefer explicit IDs, scope room keys by floor and distinguish derived IDs. Provide revision-scoped references for anonymous walls and openings. Resolve references against the original snapshot, track changes within the batch and reject ambiguous or deleted targets. Return new IDs for creates, allow local aliases and report ID changes. No mass ID insertion on open. Detect normalization changes that would silently retarget HA bindings.
3. **Edit safely.** Apply commands to a temporary document, validate affected constraints and references, then commit once. Error includes operation index, code, target, field and a suggested correction. No partial mutation on error. Browser gets one undo entry. CLI checks revision under a cooperating writer lock, rechecks before atomic replacement, preserves permissions and rejects stale writes. Document limitations with external editors. An unsaved browser buffer must be reconciled before a competing disk save.
4. **Render only when needed.** Plan SVG requires no WebGL, model downloads or full export. Offer a small raster when the client needs pixels. Fast 3D uses existing scene geometry and a fixed camera with shadows, labels and postprocessing off by default. Provide crop, optional numbered picks with a short ID map, explicit proxy flags and a full fidelity fallback. Wait for the requested revision and completed frame. Return a file path, dimensions, view bounds and warnings, never base64 in stdout. Cache only after profiling, keyed by source, referenced assets, renderer version and view options.
5. **Verify cheaply.** Return changed IDs, relevant dimensions, warnings and a compact diff. Include focused queries for clearances, overlaps, room membership and nearest wall distances. Use the same geometry tolerances in the UI. A failed query should tell an agent what to ask next without dumping the model.

## Release exercises

Run with synthetic fixtures in the repo plus both public ha-home-studio examples when available. Keep private houses out of fixtures and logs. Record browser, viewport, hardware, sample size and revision. Proposed performance budgets require baseline measurements.

| Exercise | Pass condition |
|---|---|
| Start empty | Draw a 6 × 4 m wall loop using numeric entry, add a 0.9 m door, derive a room and check clear area independently from wall thickness. Undo and redo each step. |
| Renovate | Edit an angled wall next to a window and an L-room. See affected openings and room edges. Invalid changes explain why and leave source intact. No lost bindings after reopening. |
| Furnish | Place a rotated cabinet on an upper floor, set base 0.12 m and height 0.80 m. Verify local top 0.92 m and world top at floor z + 0.92 m. Move in plan, check 3D, cancel another move. |
| Recover | Cancel Save As, interrupt a drag, undo to clean, simulate a failed build, then restore a draft with a missing model. No silent loss, false save state or stale pick. |
| Agent handoff | Inspect one room, preview a batch, apply once, reopen in UI, verify equivalent edits and reject stale retries. Compare output bytes, calls and time to reading YAML and rebuilding manually. |
| Responsiveness | Measure p50 and p95 over at least 30 runs on a named machine. Initial targets on public examples are p95 under 33 ms per drag frame, under 250 ms for warm scoped queries and under 1 s for warm fast previews. Report cold starts separately. |

The [shared viewer and live dashboard plan](plan.md#shared-rendering-and-live-home-assistant-access) tracks #77–85 after the editing basics. Connected operation must preserve offline editing and fast agent previews.

Rendering polish, procedural decoration, live multi-user editing, IFC, a new file format and Home Assistant deployment are deferred. Useful next features after the basics include calibrated tracing, reusable groups, persistent dimensions and comparing design alternatives. See the optional tasks.
