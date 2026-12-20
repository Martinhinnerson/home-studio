# Editor task queue

Rows describe scope, not completion status. Consult docs/handoffs/current.md and verify against the worktree. Read the [editor decisions and acceptance exercises](editor-plan.md). IDs are stable for dispatch. Each row is one assignment. “After” lists direct prerequisites. A dash means ready. Suggested module names indicate boundaries, not files that already exist.

## Dispatch

- Start four independent assignments if capacity allows. **T01** owns browser fixtures, **B01** owns save outcomes, **C01** owns identity tests and **R01** owns room geometry. Next prioritize **T02**, **T03**, **B02** and **B05** as dependencies allow. **G01**, **F01** and **A01** can run independently of browser fixes once their own prerequisites are met.
- P0 protects data and interaction state. P1 delivers a thin end-to-end path for people and agents. P2 completes core tools and verification. P3 is optional. Start independent discovery and pure modules early. Keep P0 ahead of feature integration.
- One writer per shared file at a time, especially main.ts, tools.ts, editor.ts, viewport.ts, panel.ts and CLI main.ts. Use focused modules with narrow integration patches. The coordinator sequences overlapping changes and reviews shared contracts under [project rules](plan.md#rules-every-task-keeps). Do not combine unrelated refactors.
- Every task supplies a focused test or reproducible check. For bugs, capture the failing case first. Run the relevant Bun tests and typecheck. At each gate run the full suite and the applicable browser exercises. Report skipped checks and reasons. Preserve existing work and public examples.
- Hand off only the row, relevant decision, prerequisite interfaces and fixture names. Report changed paths, tests, remaining risks and the next unblocked IDs. Keep long logs and screenshots as files. Do not send the whole project to every agent.

~~~text
Take <ID> in docs/editor-tasks.md. Read its linked decision and the project rules.
Work only on this assignment. Reproduce or specify the failing check first.
Deliver the smallest tested change satisfying the row. Preserve YAML and HA semantics.
Report files, verification, limitations and any shared contract needed.
~~~

## Short delivery slices

Each slice includes the prerequisites of the listed tasks. Demo it as soon as ready. The gates below cover wider regression testing.

1. **Trust the current editor** — Q01. Cancel a drag and a save, change floors, undo and reopen.
2. **First useful agent loop** — A02, A03, A04 and A05. Query a chair, move it on a copy, inspect a local drawing and reject a stale repeat. Do not wait for the full inspector or room detection.
3. **Draw to measurements** — G07, P05, W02 and W04. Build a measured shell with an opening from an empty floor.
4. **Edit a room and furnish it** — R04, R05, F05 and F06. Switch plan to 3D without losing the target. Compare with A07.
5. **Complete the core** — Q02 then Q03. Run the human and agent exercises against the same fixtures.

## Test foundations

| ID | Priority | After | Scope and owner | Acceptance |
|---|---|---|---|---|
| T01 | P0 | — | Browser harness in test/browser with a tiny public house | Launch on an ephemeral port, wait for the intended build and a rendered frame without sleeps, fail on console errors, capture failure artifacts and clean up. |
| T02 | P0 | — | test/fixtures/editor with annotated YAML | Include empty, offset, angled, unsorted multi-floor and duplicate-name cases with comments, HA links, null floor, missing model and known bounds. Separate valid from intentional errors. |
| T03 | P0 | T01 | Browser input helpers | Drive real pointer, keyboard, touch and blur events by projected house point. One test selects a known object at two zooms and pixel ratios. |
| T04 | P1 | T01,T02 | Benchmark runner | Record input-to-frame time, build count, geometry/material counts, CLI bytes and cold/warm timing. Repeated runs use fixed views and exclude private data. |

## B — prevent lost work and surprising edits

| ID | Priority | After | Scope and owner | Acceptance |
|---|---|---|---|---|
| B01 | P0 | — | files.ts and main.ts save results | Distinguish cancellation, completed write, download initiation and failure. Cancel or deny Save As and confirm dirty state and handle survive. Download never claims verified disk persistence. |
| B02 | P0 | B01 | editor.ts saved baseline and history.ts | Compare against the last saved text. Edit, save, undo and redo report correct dirty state. No-op edits preserve redo. An earlier save finishing late cannot mark newer edits clean or change a new file's handle. |
| B03 | P0 | B02 | files.ts disk conflict checks | Simulate external edits after open. Offer reload, save copy or explicit overwrite. Check before writing and describe browser file API race limits. |
| B04 | P0 | B02,T02 | Autosave store and restore UI | Separate drafts by document identity even for identical filenames. Flush pending edits on switch, ignore late writes, distinguish clean copies, restore text with a relink option for assets. |
| B05 | P0 | T03 | main.ts gesture routing and Tool cancellation hook | Capture initiating tool and pointer. One threshold tracks maximum travel. Escape, blur, lost capture, pointercancel and tool change release controls without click, wall start or history. |
| B06 | P0 | B05 | MoveTool preview rollback | Restore all child transforms on abort, rejected edit, tiny drag and out-and-back. Releasing at a new position commits the final pointer position exactly once. |
| B07 | P0 | B05 | Touch and navigation ownership | A second touch cancels draft before pinch. Space-pan and middle drag never draw. Double click or Enter ends a chain once. Test mouse, trackpad and simulated touch. |
| B08 | P0 | B05 | main.ts floor, view and tool transitions | Switch floors mid-draft and while selected. Clear hidden targets, overlays and pending grabs. Delete, R and Paint cannot affect the previous floor. Disable irrelevant controls per mode. |
| B09 | P0 | C01,T02 | editor.ts selection identity | Delete or reorder adjacent walls, openings and duplicate items. Resolve the same target or clear selection through undo and redo. Never follow a reused array index. |
| B10 | P0 | T02 | editor.ts and model.ts build lifecycle | Tag requests with document generation and revision. Delay A, open B, finish A last. Ignore stale geometry, errors and status, resync worker root cache, expose readiness for tests. |
| B11 | P0 | B10 | Viewport and inspector error state | Fail normalization or model load. Label last good view, block stale edits by picking, expose offending path and allow repair or undo. Recovery clears the warning. |
| B12 | P1 | B08,T02 | Floor controls in panel.ts | Choose default by elevation. Add a floor using explicit level or editable clear height and slab gap. Show new level, reject duplicate IDs and preserve existing order. |
| B13 | P1 | B02,B05 | Inspector field lifecycle | Enter commits once, Escape restores, invalid values stay editable. Save while typing captures valid pending edits. Undo while typing affects only the field. Rebuilds preserve focus and scroll. |
| B14 | P1 | B08,B09 | Selection controls and picking | Cycle overlapping targets, select through an object list, frame selection and hide or lock a layer. Excluded objects cannot be picked or deleted. Reset visibility restores them. |

## C — common operations for both clients

| ID | Priority | After | Scope and owner | Acceptance |
|---|---|---|---|---|
| C01 | P0 | — | Identity characterization in test/editor-identity | Demonstrate explicit and derived IDs, duplicate suffix changes, anonymous walls, openings and room keys through rename, reorder and deletion. Document unsupported identities. |
| C02 | P1 | C01,T02 | Pure reference resolver | Resolve scoped keys and revision-bound anonymous references. Duplicate, stale and deleted references fail explicitly. A read leaves YAML byte-identical. |
| C03 | P1 | C02 | Shared command executor around HouseDocument and edits.ts | Start with move and turn. Stage edits, normalize, validate and return compact changes. A failed second operation preserves exact original text. Support aliases and sequential targeting after insertions. |
| C04 | P1 | C03,B02,B09 | Browser command adapter | Route move and turn through C03. One batch yields one history entry, autosave and rebuild. Verify same document output through direct and UI calls. |
| C05 | P1 | C02 | Reference impact checker | Before rename, delete or copy, list affected room, device, sensor and generated identity references. Block ambiguous remaps. Copy never silently duplicates an HA entity. |
| C06 | P1 | — | Shared units parser and formatter | Accept m, cm and mm, decimal comma or point in single-value inputs and signed elevations. Reject ambiguous input, NaN and forbidden negatives. No rounding drift on repeated display. |
| C07 | P2 | C03,C05 | Multi-selection command set | Shift-select and marquee, move, rotate about stated pivot, duplicate and delete as one action. Fresh IDs, no half-applied operations and exact undo. |

## G — precision, grid and camera

| ID | Priority | After | Scope and owner | Acceptance |
|---|---|---|---|---|
| G01 | P1 | — | Pure grid spacing and extent math | Derive minor and major lines from visible world bounds and pixel scale. Test negative coordinates, extreme zoom, empty space and nonzero origin with bounded line counts. |
| G02 | P1 | G01 | viewport.ts grid renderer | Pan beyond the model and zoom continuously. Grid covers the visible work plane, avoids flicker and releases old materials and geometry. No growth after 100 toggles. |
| G03 | P1 | G01 | snap.ts candidate ranking | Return target ID, kind, distance and point. Test endpoints, intersections, centres, faces and grid, deterministic ties and hysteresis near a boundary. Ignore zero-length segments. |
| G04 | P1 | G03,B05 | Shared tool snapping controller | Use the same candidate for preview and commit. Free disables magnets, grid off leaves geometry snaps available, axis lock preserves its constraint. Test rotated furniture and angled walls. |
| G05 | P1 | G02,G04 | Grid controls, hints and overlay | Independently toggle grid visibility and snap classes. Display effective spacing, snap interval, target glyph and coordinates. Preferences never write the HA fuse-box grid field. |
| G06 | P1 | B08,T03 | Camera state in viewport.ts | Keep separate plan and orbit framing. Switch floors at very different elevations and return to same focus. Cursor zoom, fit floor and fit selection work in portrait and wide views. |
| G07 | P1 | C06,G04 | Numeric draft input | Enter length and bearing, X/Y or axis distance while drawing. Explicit input beats snap. Escape cancels. Draw a measured loop without positioning the mouse precisely. |

## P — measured 2D floor plan

| ID | Priority | After | Scope and owner | Acceptance |
|---|---|---|---|---|
| P01 | P1 | C02,T02 | Pure plan primitives and world-to-screen transforms | Supply floor bounds, stable pick references, ordered layers and invertible coordinates. No DOM, WebGL or model asset dependency. North stays up on screen and SVG. |
| P02 | P1 | P01 | Wall and opening primitives | Reuse builder conventions for thickness, joins and cut positions. Check angled wall, T-junction, window gap and both door hinge and swing directions against known coordinates. |
| P03 | P1 | P01,R02 | Room and stair primitives | Draw continuous room fills and outlines, readable names, net area and stair direction. Concave labels sit inside, null floors remain selectable. |
| P04 | P1 | P01,F01 | Furnishing primitives | Draw rotated footprints and optional simplified symbols, distinguish proxies and overhead fixtures. Validate extents against built examples. |
| P05 | P1 | P02,G06 | Browser plan renderer behind existing Plan button | Render shared primitives in a dedicated layer, suppress duplicate 3D surfaces, align grid and draft overlays at multiple zooms. Allow blank-floor editing. |
| P06 | P1 | P05,P03,P04,B14 | Plan hit testing and layer controls | Use screen-space tolerance, handles before shapes and active layer priority. Pick a room through furniture, an opening before its host and no hidden layers. |
| P07 | P2 | P06,C06 | Dimension overlay and measure tool | Show clear versus centreline lengths, selected wall offsets, chain totals and scale bar. Avoid overlapping labels at small scales. Measuring changes no YAML. |
| P08 | P2 | P06,B12 | Read-only floor underlay | Trace a second storey against an aligned lower plan with optional snaps. Underlay cannot receive edits. Floor switches clear references. |

## W — walls and openings

| ID | Priority | After | Scope and owner | Acceptance |
|---|---|---|---|---|
| W01 | P1 | C03,G03 | Pure wall graph and diagnostics | Classify endpoints, T-junctions, crossings, duplicates, overlaps and near misses in metres. Opening gaps do not break host connectivity. Return offending refs without modifying source. |
| W02 | P1 | W01,C04,G07 | Wall creation and endpoint commands | Draw connected measured segments. Reject zero length and exact duplicates. Preview affected neighbours and allow deliberate detachment. Cancel loses only the pending segment. |
| W03 | P1 | W01,C06 | Shared opening constraints | Resolve actual floor defaults. Validate width, height, sill, head, jamb clearance, overlaps and host length before adding or moving. Check angled and reversed hosts. |
| W04 | P1 | W03,C04,G04 | Opening tool and inspector | Place and slide by centre or precise offset from either end. Display remaining spans, flip hinge and swing and preserve door metadata after reload. |
| W05 | P1 | W02,W03,C05 | Wall resize and translate | Preview anchored end, connected endpoints and openings. Block a change stranding an opening. Valid move preserves finishes, host references and one-step undo. |
| W06 | P2 | W05 | Explicit split, join and reverse | Preserve world positions of openings, physical finish sides, hinge and trim. Reject incompatible merges or cuts through openings. Show remaps before applying. |

## R — rooms as editable spaces

| ID | Priority | After | Scope and owner | Acceptance |
|---|---|---|---|---|
| R01 | P1 | — | Pure polygon validation and tests | Handle repeated closing point, winding, short edges, self-intersections, collinearity and zero area. Return offending edge indices. Never silently reshape a bow tie. |
| R02 | P1 | R01,T02 | Shared room geometry queries | Compute rectangle union area without double counting, polygon area, bounds, interior label and containment. Preserve first rectangle label semantics. Test an L, overlaps and shared edges. |
| R03 | P1 | R02,C03 | Room create and reshape commands | Accept rects or points, preserve representation and null floor when possible. Keep key, name, HA area and sensors. Reject invalid commit with actionable edges. |
| R04 | P1 | R03,G04,P05 | RoomTool drawing and finishing | Click corners or drag rectangle. Preview area, snap closure, Backspace one point and finish once on Enter or double click. Invalid outlines stay repairable. |
| R05 | P1 | R03,P06 | Room handles | Move edges and vertices, insert and remove points and resize a rectangle numerically. Preview area delta. Multi-rectangle rooms retain their component rectangles unless conversion is explicit. |
| R06 | P1 | R03,C05,P06 | Room list and inspector | Select by name through furnishings. Separate display name, key, HA area and measured area. Show contents and ambiguous membership. Rename display name without changing bindings. |
| R07 | P2 | W01,R02 | Enclosure finder | For a clicked seed find the bounded interior face using actual wall widths. Test shared wall, T, angled turn, door, gap, shaft and exterior click. Flag unsupported topology instead of filling the wrong space. |
| R08 | P2 | R07,R04 | Create room from enclosure | Preview boundary and area before confirmation. Highlight exact leaks and existing room conflicts. One accepted command creates only a room. |
| R09 | P2 | R05,W05 | Wall-to-room impact preview | Compare before and after footprints. Offer updating uniquely matched boundaries in the same transaction. Uncertain matches and open-plan zones require explicit resolution. |
| R10 | P2 | R06,C05 | Split and merge rooms | Preview union or division, survivor key, floor material and HA reassignment. Preserve area within documented tolerance. Refuse unrepresentable results. Undo restores both originals. |

## F — furnishing, placement and elevation

| ID | Priority | After | Scope and owner | Acceptance |
|---|---|---|---|---|
| F01 | P1 | — | Pure catalogue and dimension resolution | Inventory supported types from builder sources. Resolve defaults, size, rect, radius, pivot and footprint. Compare built-in sofa, cylinder, rotated table and custom model against geometry. Mark unknown bounds. |
| F02 | P1 | F01 | Searchable add panel | Replace duplicated type suggestions with shared catalogue. Filter by category, name and dimensions, support keyboard choice, show library availability. Browsing never inserts an object. |
| F03 | P0 | C01,T02 | XY transform preservation in edits.ts and core/document.ts | Verify supported at vectors, rect and point groups retain elevation and trailing components. Unsupported transforms fail explicitly. Round-trip comments and IDs. |
| F04 | P1 | F01,C03,C06,F03 | Elevation and dimensions adapter | Distinguish placement base, object size, top, ceiling clearance and world Z. Resolve inherited fields. Test upper floor, basement, raised site and lamp kinds. Reject unsupported size edits. |
| F05 | P1 | F02,F04,G04,C04 | Cursor placement tool | Ghost shows actual footprint, orientation and elevation in 2D and 3D. Rotate before placement. Click inserts at preview with unique ID and selects it. Escape inserts nothing. Repeat only when enabled. |
| F06 | P1 | F04,B13,C04 | Transform inspector | Always expose supported X, Y, base, rotation and dimensions including omitted defaults. Allow top-driven base change without resizing. Reset removes override. Verify real mesh after reopen. |
| F07 | P1 | F06,B06,G04 | Direct manipulation | Move on a plane through the grabbed point, constrain axis, adjust Z via handle and rotate about visible pivot. No jump on elevated objects. Arrow nudge and numeric entry share commands. |
| F08 | P2 | F01,R02 | Clearance queries | Return measurable wall distances and overlaps for rotated footprints with vertical intervals. Ignore mere contact. Flag approximation, distinguish stacked items and report doorway interference. |
| F09 | P2 | F08,F05 | Surface placement and alignment | Preview support top, wall offset or adjacent item alignment. One-time placement on a table respects base and floor elevation. Report collisions without silently moving other objects. |
| F10 | P2 | F07,C07 | Arrange and transfer | Align or distribute selection and copy to another floor. Choose preserve local or world height. Show resulting IDs, bindings and elevations before commit. |

## A — low-token agent workflow

Refer to the proposed [command contract](editor-plan.md#a-small-interface-for-agents). Keep stdout machine-readable and diagnostics bounded. Add each new operation through the same command registry used by humans.

| ID | Priority | After | Scope and owner | Acceptance |
|---|---|---|---|---|
| A01 | P1 | C01 | CLI envelope, argument parsing and help | Versioned JSON, exact-source revision, units, error codes, exit statuses and per-command schema help. Reject unknown flags or operators. Existing CLI calls still work. |
| A02 | P1 | A01,C02 | inspect and focused get | Summary, floor, kind, ID, field selection and paginated bounds queries. Stable ordering and revision-bound cursors. No accidental sensor or model dump. Measure bytes on examples. |
| A03 | P1 | A01,C03 | edit stdin and dry run | Accept a bounded JSON batch with aliases. Return only relevant changed fields, created IDs, warnings and operation-indexed errors. No writes by default. |
| A04 | P1 | A03,B03 | Disk commit adapter | Require explicit write and expected revision. Test two competing writers, crash before replacement, permission failure and replay. No truncated file or duplicate insert. |
| A05 | P1 | P02,A01 | Headless plan SVG | Produce floor, bounding-box or target crop with scale and optional short ID legend. Escape text. No WebGL, external assets or full GLB build. Check extents against P02. |
| A06 | P1 | A05,P03,P04 | Complete plan preview and small raster | Add room and furniture layers, adjustable pixel budget, labels toggle and PNG output. Match browser coordinates. Report omitted or approximate items. |
| A07 | P1 | A01,B10,G06 | Fixed-camera fast 3D preview | Render one requested floor or focused object from existing scene, skip shadows and app chrome. Wait for requested revision. Provide dimensions, bounds and missing-asset flags. Fail clearly if renderer unavailable. |
| A08 | P2 | A03,A06,A07 | Proposed change preview | Render a dry-run batch in memory with identical before/after framing. Limit to affected region plus context. Disk, browser autosave and history stay unchanged. |
| A09 | P2 | A02,R02,F08,W03 | Focused spatial queries | Answer contents, nearest surfaces, clearances and violations with IDs, distances and units. Return multiple matches for ambiguous boundaries. No screenshot needed. |
| A10 | P2 | A04,W02,W04,R03,F05 | CLI command coverage and recipes | Expose measured walls, openings, rooms, placement, elevation and transforms. Discover capabilities by command. Replay a fixture from empty to furnished and compare to browser result. |
| A11 | P2 | A07,T04 | Preview profiling and optional cache | Compare cold and warm runs with full viewer. If measured gains justify caching, invalidate on asset, source, resolution, camera and renderer changes. Bound memory and disk usage. |
| A12 | P2 | A10,A08,A09 | Short agent guide and transcript tests | Demonstrate inspect, query, preview, apply and verify. Record calls, bytes, optional tokens and image pixels against whole-file baseline. Include stale retry and missing model cases. |

## Release gates and optional extensions

| ID | Priority | After | Scope and owner | Acceptance |
|---|---|---|---|---|
| Q01 | P0 | B01,B02,B03,B04,B05,B06,B07,B08,B09,B10,B11,F03 | Recovery gate | Run the recovery exercise with delayed writes, failed workers and pointer loss. Require no lost change, unintended edit, stale selection or false clean state. |
| Q02 | P1 | Q01,P06,W04,W05,R04,R05,R06,F05,F06,F07,G05 | Manual workflow gate | Draw, edit, furnish and reopen using a mouse and keyboard. Repeat critical paths at narrow width and with touch. Compare measurements and HA links after undo and reload. File each remaining failure separately. |
| Q03 | P2 | Q02,A12,A11,R08,R09,R10,W06,P07,P08,F09,F10 | Combined release gate | Run all release exercises, full tests and typecheck. Compare common command output, exports and preview coordinates. Publish timings and unresolved limitations in the repo. No HA deployment. |
| X01 | P3 | Q03 | Calibrated plan tracing | Import local image, set scale from two known points, align and lock underlay. No image bytes in HA output. |
| X02 | P3 | Q03 | Reusable furniture groups | Save a selected arrangement as a template. Insert at a chosen pivot with fresh IDs and no copied bindings. |
| X03 | P3 | Q03 | Persistent measurements | Prototype anchored dimensions that flag broken references after deletion. Keep annotations separate from physical geometry. |
| X04 | P3 | Q03 | Alternative layouts | Compare two revisions using a local change list and matched views. Accept selected changes through the same validated commands. |

Q01 can proceed while independent P1 modules are built. Q02 proves the manual workflow with explicitly drawn rooms. Q03 adds enclosure automation, advanced manipulation and agent parity. Optional work does not block release.
