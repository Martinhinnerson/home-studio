# home-studio: plan

3D modelling software for houses. One house file (YAML) describes the house; home-studio builds it into a 3D model with no Blender, in the browser (the editor) or headless (`bun src/cli/main.ts build`). ha-house3d becomes the Home Assistant layer: it shows the model home-studio builds (`house.glb` and `twin.json`, the same contract as today) and binds entities to it.

Runtime: Bun (TypeScript, tests, bundling, the dev server). Geometry: our own kernel (`src/geom/mesh.ts`), exported with our own GLB writer. three.js 0.170 (the version the HA card vendors) only in the editor and for viewing. Licence: MIT (code); CC0 (model library).

## Rules every task keeps

- **A wall's finish is a property of the wall.** Plaster, paint, tiles, skirting, trim and the plinth are never separate parts, list entries or meshes: they are built into the wall's own objects and go where the wall goes.
- **The house is a digital twin.** Only what really exists is shown on the owner's house. Decorations and made-up objects are off by default (opt-in).
- **No hard-coded house.** Nothing in the code knows one particular house: no names (Swedish or English), coordinates or numbers from it. What a house needs, its house file says.
- **Contracts:** `src/core/spec.ts`, `src/geom/scene.ts`, `src/geom/mesh.ts`, `src/geom/materials.ts`, `src/io/contracts.ts` and `src/build.ts` are shared. A task that needs one changed says so in its report and does not change it itself.

## Phase 1 (in parallel)

| Task | What | Owns |
|---|---|---|
| A. Format | The house file, format 1: load YAML (keeping comments, for editing), validate (JSON Schema), `normalize()` to `spec.ts`, stable uids, a `HouseDocument` with edit operations (set, insert, remove, move an item, change a wall) that keeps the file's comments and order; `docs/format.md`. Superset of the ha-house3d house file, plus `site.roofs: [...]` (several roofs, each over its own rectangle and floor), no `site.card`. | `src/core/*` except `spec.ts`; `schema/`; `docs/format.md`; `test/core.*` |
| B. Model I/O | GLB writer: a `SceneNode` tree (z up) → `.glb` (y up), extras, one node per floor root, materials (colour, roughness, metal, alpha, emissive). GLB reader: `.glb` → `Model` (`src/io/contracts.ts`). Both work in Bun and the browser. | `src/export/glb.ts`, `src/io/glb-read.ts`, `test/io.*` |
| C. Floors | Port of ha-house3d `builder/house3d_builder/blender/floor.py`: walls (straight and angled, mitres), openings, the cut at `cut` (objects below and above it, the cap), the façade and plinth as the outer wall's own, finish per face, skirting and casings in the wall's own objects, windows (frames, glass, sills), door leaves, rooms (floors), sloping ceilings, stairs, sensors. Same object names, roles and extras as today (see ha-house3d `docs/house-file.md`, "What the builder writes"). | `src/geom/floor.ts` (and helpers `src/geom/floor-*.ts`), `test/floor.*` |
| D. Site and things | Port of `site.py` (ground plate with holes, outdoor things, roofs: gable, hip, flat, shed; several roofs; chimney, gutters; attic ceilings), `furniture.py` and `library.py` (the 34 built-in types, the Kenney kit with material roles, own `.glb` models stretched to size), `lamps.py` (the 15 lamp kinds, glow materials, twin lamps). | `src/geom/site.ts`, `src/geom/roof.ts`, `src/geom/furniture*.ts`, `src/geom/lamps.ts`, `test/site.*`, `test/furniture.*` |
| E. Viewer data | Port of `elements.py` and the twin part of `run.py`: `twin.json` (build id and time, site with footprint, plot, centre, lift and roof for rain, floors, lamps, rooms, devices, motion, leaks, power, grid, car, elements, walls) and `building.json`. Same keys as today, so the HA card reads them unchanged. | `src/export/twin.ts`, `src/export/elements.ts`, `test/twin.*` |
| F. Editor | The browser app: `bun --hot src/app/server.ts`. A viewport (three.js) on the built scene, floors, an orthographic 2D plan, select, move and turn things, draw and drag walls with snapping, add and change openings, a properties panel, undo and redo, open and save the house file (File System Access, download as fallback) and autosave (IndexedDB). Builds in the browser through `src/build.ts`. | `src/app/*`, `test/app.*` |
| G. The owner's house | A converter from the ha-house3d house file (`src/migrate/house3d.ts`), and the de-baking of the owner's house: every object in its nine imported `.glb` models (about 200: furniture, roofs, stairs, lamp fittings, garden, window glass) becomes a proper entry: a built-in type with its real size and place where one fits, a roof in `site.roofs`, or its own model file at the origin (a library candidate). Uses the original scripts in the backup for the real dimensions, and the `place:`/`drop:` patches. No `site.card`. | `src/migrate/*`, `tools/debake/*`, the new house in `~/Projects/home/tools/floorplan/studio/` |

## Phase 2 (after phase 1)

1. **Integration:** wire `src/build.ts`; the CLI (`check`, `build`, `convert`, `serve`); build both ha-house3d example houses and compare them with Blender's build in the HA card's preview, screenshot by screenshot.
2. **The owner's house** built by home-studio and compared with today's in every view; then published to Home Assistant.
3. **The editor** on the full builder; editing the owner's house.
4. **ha-house3d** uses home-studio for building; the Blender builder is removed; the card's name-based fallbacks (Swedish object and material names) go once no house needs them.

## Phase 3

- The model library (`library/`, CC0): the sofa and the custom-built blue cabinet first (measured), made with Sculta at build time; parametric models.
- The JavaScript `apply-edits`: the card's edits written into the house file by home-studio.
- Drawings (plans as SVG/PDF) and IFC from `building.json`.
