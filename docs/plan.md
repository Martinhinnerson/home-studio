# home-studio: plan

3D modelling software for houses. One house file (YAML) describes the house; home-studio builds it into a 3D model with no Blender, in the browser (the editor) or headless (`bun src/cli/main.ts build`). Home Studio works offline and runs the live house directly when connected to Home Assistant. The integration repository, ha-home-studio, supplies the HA integration and dashboard card. Both applications use the same viewer and matching `house.glb` and `twin.json` pair.

Runtime: Bun (TypeScript, tests, bundling, the dev server). Geometry: our own kernel (`src/geom/mesh.ts`), exported with our own GLB writer. three.js 0.170 (the version the HA card vendors) only in the editor and for viewing. Licence: MIT (code); CC0 (model library).

## Rules every task keeps

- **A wall's finish is a property of the wall.** Plaster, paint, tiles, skirting, trim and the plinth are never separate parts, list entries or meshes: they are built into the wall's own objects and go where the wall goes.
- **The house is a digital twin.** Only what really exists is shown on the owner's house. Decorations and made-up objects are off by default (opt-in).
- **No hard-coded house.** Nothing in the code knows one particular house: no names (Swedish or English), coordinates or numbers from it. What a house needs, its house file says.
- **Contracts:** `src/core/spec.ts`, `src/geom/scene.ts`, `src/geom/mesh.ts`, `src/geom/materials.ts`, `src/io/contracts.ts` and `src/build.ts` are shared. A task that needs one changed says so in its report and does not change it itself.

## Current priority — standalone Home Assistant access and the Home Knowledge Graph

Start [K1 and K2](product-roadmap.md#standalone-home-assistant-and-knowledge-graph) together. The primary product is standalone Home Studio connected directly to Home Assistant over WebSocket and REST. Build on [the existing connection](ha-connection.md). Support the full set of digital twin workflows available through the user's authorized APIs, with capability discovery and explicit fallbacks for missing data.

Studio owns the physical model, registry reconciliation, knowledge graph, agent tools, simulation and digital twin behaviour. The graph joins the current project revision to an instance-scoped HA snapshot. Keep explicit bindings in the house file and transient states, credentials and derived relationships outside it. Let users and agents trace conclusions to measured, reported, confirmed or inferred evidence.

The optional HA custom integration supplies the dashboard, hosting and narrow extensions for proven API gaps. Package the same Studio application for HA OS later, after the standalone workflow passes. Neither the App nor the custom integration is required to model a house, connect directly or query the graph.

## Editing and release requirements

Use the [product roadmap](product-roadmap.md) for delivery order and the [editor plan](editor-plan.md) for editing invariants. Dispatch from the Markdown tasks in `tasks/`. The [original editor task list](editor-tasks.md) provides historical acceptance criteria. Protect edits first. Build the measured 2D plan and the compact agent interface on the same house operations. Prove a complete draw, furnish, revise and reopen workflow before further rendering polish or a Home Assistant cutover. The Phase 2 comparison checks below still apply. The new backlog supersedes its suggested implementation order.

## Shared rendering and live Home Assistant access

The [HA connection](ha-connection.md) supports entity lookup, scoped live subscriptions and session-enabled light controls. Render uses the [shared viewer](viewer-contract.md) for draft simulation and live observation. The roadmap adds a dedicated Live workspace, commissioning, history, additional device capabilities and release management.

**User workflow.** Open a house, make an edit and choose Render without saving or publishing. Choose the state source separately from the model. A draft can show real conditions while the installed dashboard continues to use its deployed model.

| Experience | Behaviour |
| --- | --- |
| Plan and 3D (with its surroundings) | Keep editing fast and usable offline. Preserve the lightweight deterministic agent previews. |
| Render · Simulated | Run the card viewer inside Studio against the draft. Adjust daylight, rain, wind, lamps, doors and occupancy without contacting HA. |
| Render · Live | Use the configured HA instance directly in Studio. Show real weather, lighting, sensors and dashboard views. Inspect entities and follow changes without rebuilding geometry. |
| Live controls | Explicitly enable control for the session. Show the instance and target before acting. Start with bound lights and expand supported actions as parity tests pass. |

**Ownership.** Home Studio owns documents, editing, local builds and the in-app experience. Maintain one versioned viewer for Studio and the HA dashboard. Move remaining authoring, validation, measurement, export and publishing tools into Studio after fixture parity (#270). Package the same viewer for both hosts (#271). The integration retains HA configuration, authentication, model hosting and service adapters. The dashboard operates independently of a running editor. Keep dashboard registration and HA integration packaging in the integration repository. Both hosts supply state and supported actions through adapters. The development server keeps credentials out of the viewer. Static builds retain offline simulation.

**Behaviour on failure.** Show disconnected, stale and unavailable states explicitly. Stop actions on disconnect, clear subscriptions on house switch and refresh state on reconnect. Never silently substitute simulated data or replay commands. Keep live state out of YAML and history. Leaving Render restores the editing session. Publishing remains a separate owner-approved operation under Phase 2. The owner chose Studio-only model editing in #41. The dashboard retains interactive device controls while #203 removes model editing.

**Foundation milestones.** The numbered tickets in `tasks/` contain acceptance checks. Use fake HA and public examples for automated tests.

| Tasks | Deliverable |
| --- | --- |
| #77 → #78 → #79 | Define the contract, extract the viewer, embed simulated draft preview. |
| #31 + #77 → #80 | Extend the existing connection with scoped live state updates. |
| #79 + #80 → #81 → #82 → #83 | Integrate the live dashboard, enable intentional device actions, compare both hosts end to end. |
| #84 → #85 | Assess repository naming independently and ask the owner to decide. |

**Repository naming.** The owner chose `ha-home-studio` in #85. Coordinate migration through #204. Review installation, updates, release links and sibling discovery before a move. That is done (the integration domain is `home_studio`); keep the old names that existing installations, card identifiers and dashboard configuration use.

## Phase 1 (original ownership map)

| Task | What | Owns |
|---|---|---|
| A. Format | The house file, format 1: load YAML (keeping comments, for editing), validate (JSON Schema), `normalize()` to `spec.ts`, stable uids, a `HouseDocument` with edit operations (set, insert, remove, move an item, change a wall) that keeps the file's comments and order; `docs/format.md`. Superset of the ha-home-studio house file, plus `site.roofs: [...]` (several roofs, each over its own rectangle and floor), no `site.card`. | `src/core/*` except `spec.ts`; `schema/`; `docs/format.md`; `test/core.*` |
| B. Model I/O | GLB writer: a `SceneNode` tree (z up) → `.glb` (y up), extras, one node per floor root, materials (colour, roughness, metal, alpha, emissive). GLB reader: `.glb` → `Model` (`src/io/contracts.ts`). Both work in Bun and the browser. | `src/export/glb.ts`, `src/io/glb-read.ts`, `test/io.*` |
| C. Floors | Port of ha-home-studio `the old Blender builder's blender/floor.py`: walls (straight and angled, mitres), openings, the cut at `cut` (objects below and above it, the cap), the façade and plinth as the outer wall's own, finish per face, skirting and casings in the wall's own objects, windows (frames, glass, sills), door leaves, rooms (floors), sloping ceilings, stairs, sensors. Same object names, roles and extras as today (see ha-home-studio `docs/house-file.md`, "What the builder writes"). | `src/geom/floor.ts` (and helpers `src/geom/floor-*.ts`), `test/floor.*` |
| D. Site and things | Port of `site.py` (ground plate with holes, outdoor things, roofs: gable, hip, flat, shed; several roofs; chimney, gutters; attic ceilings), `furniture.py` and `library.py` (the 34 built-in types, the Kenney kit with material roles, own `.glb` models stretched to size), `lamps.py` (the 15 lamp kinds, glow materials, twin lamps). | `src/geom/site.ts`, `src/geom/roof.ts`, `src/geom/furniture*.ts`, `src/geom/lamps.ts`, `test/site.*`, `test/furniture.*` |
| E. Viewer data | Port of `elements.py` and the twin part of `run.py`: `twin.json` (build id and time, site with footprint, plot, centre, lift and roof for rain, floors, lamps, rooms, devices, motion, leaks, power, grid, car, elements, walls) and `building.json`. Same keys as today, so the HA card reads them unchanged. | `src/export/twin.ts`, `src/export/elements.ts`, `test/twin.*` |
| F. Editor | The browser app: `bun --hot src/app/server.ts`. A viewport (three.js) on the built scene, floors, an orthographic 2D plan, select, move and turn things, draw and drag walls with snapping, add and change openings, a properties panel, undo and redo, open and save the house file (File System Access, download as fallback) and autosave (IndexedDB). Builds in the browser through `src/build.ts`. | `src/app/*`, `test/app.*` |
| G. The owner's house | A converter from the ha-home-studio house file (`src/migrate/house3d.ts`), and the de-baking of the owner's house: every object in its nine imported `.glb` models (about 200: furniture, roofs, stairs, lamp fittings, garden, window glass) becomes a proper entry: a built-in type with its real size and place where one fits, a roof in `site.roofs`, or its own model file at the origin (a library candidate). Uses the original scripts in the backup for the real dimensions, and the `place:`/`drop:` patches. No `site.card`. | `src/migrate/*`, `tools/debake/*`, the owner’s local Studio project |

## Phase 2 (integration and visual quality)

The builder and editor now run together. Keep the Phase 1 table as a map of ownership. Work through these gates before switching the Home Assistant builder.

### 1. Establish two independent baselines

- Run `bun run typecheck` and `bun test`. Build bungalow and small-villa from the sibling ha-home-studio examples. Record the input revision and build commands. Keep personal files, entity IDs and screenshots of the owner's home out of committed fixtures.
- **Card compatibility** — load each GLB with its matching twin in the ha-home-studio preview. Compare against the Blender build from the same YAML. Ignore timestamps and generated build IDs across runs, but verify the pair belongs together. Check floor roots, transforms, units, material roles, entity targets and missing or duplicate IDs before comparing pixels.
- **Editor appearance** — run `bun run dev` and open `/?example=bungalow&tool=paint` and `/?example=small-villa&tool=paint`. Capture at 1280×800 and a narrow portrait size after the worker finishes and a frame renders. Keep browser, pixel ratio and camera fixed. Review changes in framing, seams, shadows and control overlap separately from card parity.

### 2. Make the cutaway easy to read and edit

Use the [reference thumbnail](https://i.ytimg.com/vi/bhfZ-GUJEI4/maxresdefault.jpg) for the high oblique view, warm neutral background, compact view controls and grouped colour samples. Preserve the owner's finishes. Rendering preferences stay in the editor.

- **Implemented first pass** — 3D isolates the active floor. Context restores the site and lower floors. Plan keeps its metre grid and Outside shows the shell. Paint offers six palettes. Choosing a sample sets the brush. Only applying it edits YAML.
- **Next rendering pass** — fit the shadow camera to the building bounds, including houses away from the origin. Compare contact shadows under furniture and skirting with ambient lighting alone. Check dark finishes, glass and bright walls for lost detail. Measure frame times during orbit and wall dragging before adding ambient occlusion. Preserve on-demand rendering and dispose of replaced GPU resources.
- **Next interaction pass** — make the inspector collapsible on small screens. Keep the plan and floor switcher reachable with the keyboard open. Add a browser regression test for selecting a swatch, painting one wall face, undoing, redoing, saving and reopening. Assert the opposite face, comments, IDs and unrelated materials survive. Check that hidden site objects cannot be picked and return with Context.
- **Review matrix** — bungalow basement and ground floor, villa stairs and upper floor, both exteriors. Check cut caps, openings, roof visibility, garden lights, selection alignment and framing. Include a synthetic long, off-origin floor to catch camera assumptions.

### 3. Prove a safe Home Assistant handover

1. In the card preview exercise a lamp, door, room occupancy and a sensor. Check floor changes, rain roof and exterior states. Record mismatches against the baseline with the smallest reproducible public fixture.
2. Build the owner's house into a staging directory. Review each floor and the exterior against the current installation. Confirm imported furniture dimensions, pivots, materials and entity bindings. Rebuild after an edit and verify stable identities.
3. Before publishing, keep the last working GLB and twin together and test restoring them. Publish only with owner approval. Verify the running card loads the matching pair and reacts to entity changes.
4. Switch the ha-home-studio builder after both examples and the owner's house pass. Retire Blender and legacy name fallbacks separately, once fixtures prove that supported houses resolve by metadata alone.

## Phase 3

- The model library (`library/`, CC0): the sofa and the custom-built blue cabinet first (measured), made with Sculta at build time; parametric models.
- If the owner retains dashboard editing in #41, implement JavaScript `apply-edits` to import card edits into the house file.
- Drawings (plans as SVG/PDF) and IFC from `building.json`.
