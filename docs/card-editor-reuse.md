# What Home Studio can reuse from the card's old editor

Audit of 2026-12-21. The old editor is `custom_components/house3d/frontend/` in ha-home-studio, as it was on that day (the product was then called House 3D, and the file names below are of then) (plain JS, three.js 0.170, about 18k lines in total). The new one is `src/app/` here. "File:lines" below are approximate. Nothing in either source tree was changed to write this.

For the command-line authoring tools (builder, schema, measuring, drawings, IFC, assets, publishing) and their retirement gates, see [legacy-inventory.md](legacy-inventory.md).

## 1. Why so much is rebuilt: the two editors edit different things

**Old: it edits the built output, as a layer on top.** `house-3d-edits.js:1-35` says it plainly. An edit is `{ op: move|remove|color|add|wall, target: {uid, src, name}, move: {dx, dy, rot, pivot} … }`. Edits are kept in HA's register as `edits:<floor>` items (`regKey`, l.46). The card replays them over the loaded glTF and `twin.json` (`applyAll`, EditStore l.141-587). Walls are the same: the old wall is discarded in the shader (`GONE_LINE`, `uCutGone` boxes, `house-3d-walls.js:25`) and `WallPreview` draws a new box. Only later does the Python step `apply-edits` (`edits.py` in the builder of then) write them into `house.yaml`. It finds the target by uid or `src` plus name, and refuses to write on a mismatch. Undo is a list of edit diffs (`diffLists`, `replayStep`). Nothing is validated until the builder runs.

**New: it edits the source file.** `src/app/edits.ts` calls `HouseDocument` (`src/core/document.ts`), which splices YAML text so comments and order survive and re-parses and validates after each edit. `History` (`history.ts`) is a stack of whole-file text snapshots. The scene is rebuilt from the file after each edit (`build-worker.ts`). Tools such as `tool-walls.ts` and `tool-move.ts` produce `EditCommand`s (`commands.ts`).

**What that means for reuse**
- Code that only reads the scene or draws on it ports almost unchanged: the grid shader, plan drawing, labels, the look, overlay shapes, and the export, which reads walls and `planData`. Only the input has to change, from `twin.json` / `card._floors` to `House` / `floorWalls(raw, fi)`.
- Code that writes an edit has to be re-targeted. Each of these needs only its geometry and gesture logic kept, with the output changed to `HouseDocument.set/insert/moveItem/setWallLine`: the gizmo `onEnd({dx,dy,rot,pivot})`, `WallTool` (it emits `{from,to,thickness}` edits), `_color`, `_remove`, `_addOf`, `mergeEdit`, `composeMoves` and the EditStore. Do not port the edit store, `mergeEdit`, the register, `apply-edits`, the "Changes" sheet's replay logic or the shader "gone" boxes. They exist only because the old editor could not touch the source.
- Do not import old modules directly: they are `shadowRoot` + `card._xxx` coupled, with CSS inside the JS and `tr()` for i18n. Port by copying the maths and shaders into TypeScript modules.

## 2. Feature table

Port column: **A** = almost direct (reads the scene or draws), **B** = adapt (writes edits), **C** = not worth it. "HS" is how complete home-studio is today.

### Tools, gestures, snapping

| Feature (old file:lines) | HS | Port | Notes |
|---|---|---|---|
| Select by click, props sheet (`edit.js` 1388-1480) | Good: panel.ts, inspector.ts, element-info.ts | C | HS has the richer inspector. |
| Move gizmo: drag over floor, turn ring with 15° ticks, Shift = free, two-finger turn (`gizmo.js` 162-300, 420-545) | Good: `tool-move.ts` ring (l.127-), Shift/Alt, X/Y lock, Ctrl-copy | C | No two-finger turn on touch (task below). |
| Snap to wall faces and item edges and centres within 8 cm, magenta guide (`gizmo.js` 33, 339-372) | Better: `snapCandidates`, 8 kinds, hysteresis (`snap.ts` 175-372), `tool-item-snap.ts` | C | |
| Distance to the nearest wall on each side while moving (`gizmo.js` 316) | Yes: `mv-gap` in `tool-move.ts:524` | C | |
| Wall tool: draw, drag ends and middle, typed length, guides (`walls.js` 270-870) | Good: `tool-walls.ts`, FloatInput, `snapPoint` | C | #46 (snapping to existing walls is flaky) is open. The old `_snap/_cands/_ray` (l.327-400) is a reference for extension rays and across-wall snaps. |
| Wall faces painted by side (`walls.js` 128-225, edit.js `_paintWall`) | Yes: finish per face segment (`tool-paint.ts`) | C | Old stores `finish {n,s,e,w}`; HS does it per segment, which is better. |
| Add furniture from a catalogue sheet (`catalog.js`, `edit.js` `_place`) | Better: `library.ts`, thumbs, drag from card, Repeat | C | |
| Remove, Duplicate (`edit.js` 1227-1245) | Yes (Del, Ctrl-drag copy) | C | |
| Paint: palette, hex field, recent colours, eyedropper (Alt-click or long press) (`edit.js` 1502-1560) | Partial: 6 palettes, Alt-click; no recent colours | B | Task: recent colours. |
| Measure tool (chain of distances) | Yes: `MeasureTool` in `tools.ts:30` | C | |
| Dimension tool: user-placed dimension lines kept on the plan (`edit.js` 1021-1090, `plan.js` 140-160 `dimGeom`) | Missing. `plan-dims.ts` shows dims of the selected wall only | B | Task. `dimGeom` (extension lines, 45° ticks, text kept upright) is pure and ports as is. Needs somewhere to store them (a `dims:` list in the house file or a sidecar). |
| Notes pinned to the model, replies from an agent, over an HA to-do list (`edit.js` 1599-1648) | Different: tasks/ + `task-marks.ts` (dev only) | C | HS has its own task system. |
| Sketch on surfaces: rect, path, text (`sketch.js`) | Yes: `src/tasks/sketch.ts`, #34 | C | |
| Changes list, with go-to and per-change undo (`edit.js` 1481-1500) | Missing; only linear undo | B | Task. A list of the history's snapshots with a summary line each. |
| Keyboard: G snapping, Esc, Del, Ctrl+Z (`edit.js` 1649) | Better: `shortcuts.ts`, help sheet | C | |
| Plan view: glides the camera to straight above and back (`gizmo.js` `_fly` 590, `plan.js` enter/exit 272-350) | Instant switch (`viewport.ts` `setMode`) | A | Task: glide. |
| Touch: bottom sheets, one-finger pan in the wall tool, long-press picks (`edit.js` 1306, `walls.js` 860) | Partial: `gesture.ts`, narrow layout | B | Fold into the touch task. |

### Plan drawing, grid, labels

| Feature | HS | Port | Notes |
|---|---|---|---|
| Plan style (`plan.js` 33-34): `INK 0x30353d` walls and symbols, `PAPER 0xf1efe9`, openings cut as paper-coloured gaps, door leaf with a dashed swing arc (14 segments, every other one drawn), windows as thin lines | Own style: wall fill `#38443f`, solid thin swing arc, window `#e1f4f4`, greenish paper `#edf0ec` (`plan-walls.ts` 15, 50, 77; `style.css:113`) | A | Task: match ink, paper and the dashed swing. |
| Room labels: name 600 12px with a white halo, area 500 11px beneath, a `tiny` class drops the area (`plan.js` 24-30, `_build` 405-412) | Yes, with a stroke halo (`plan.ts` labels) | A | Check sizes. Hide the area when the room is tiny. |
| Metric grid shader (`grid.js` 33-63, 113-150): 1 m, 0.5 m and step lines faded in by `fwidth` pixel spacing, edge fade, colour `0x16222e` | A `gridLayout` that picks 1/2/5/10 steps (`grid.ts`) | A | Task. The pixel-based fade stops grey blur. 3D floors get it too. |
| Guide lines `0xe040fb`, snap dots `0x4fc3f7`, dims `0xffc107`, pill labels `rgba(10,14,20,.82)` white 12px 600, length label in the primary colour (`grid.js` 25-30, 166-220) | Similar: `tool-overlay.ts` tags, markers `#e040fb`; dim tag is a pale box | A | Cosmetic. Part of the plan-style task. |
| Footprint rects, hot dots (`grid.js` `feedback`) | Partly | C | |
| Walls/openings/rooms layers, pick order | Better (`plan-pick.ts`) | C | |

### The look (details in section 3)

| Feature | HS | Port | Notes |
|---|---|---|---|
| ACES tone mapping, sRGB, RoomEnvironment reflections (`card.js` 1470-1504) | None: no tone mapping, no environment | A | Task. |
| Hemisphere + sun + fill lights, PCF soft shadows 2048 | Own values (`viewport.ts` 86-96) | A | Part of the same task. |
| GTAO ambient occlusion with a depth trust patch (`card.js` 4894-4960) | None | A | Task (optional, off in plan). |
| Selection highlight: `Box3Helper 0x4fc3f7`, handles `0x4fc3f7` | Orange outline lines `#ff7a1a` (`overlay.ts` `outlineOf`, `prismEdges`) | C | HS's outline suits an editor better. Keep it. |
| Glass: `0x46586a`, rough 0.08, opacity 0.62 (`card.js` 1928) | Material from the builder (`geom/materials.ts`) | A | Compare in the look task. |
| Sky gradient and fog (`card.js` 3364, 3890-3920) | Flat `#e9e9e4` | C | Weather is the card's job. A plain gradient at most. |
| Floor and wall patterns drawn on canvas (herringbone, planks, tiles, brick) (`card.js` 174-300) | None: #50 | A | In progress (#50). |
| Lamps and device light, night, weather, game mode | None | C | Not editor features. #38 covers devices. |

### Cutaway and wall lowering

| Feature | HS | Port | Notes |
|---|---|---|---|
| Sims cutaway: walls between camera and target lowered to 1.25 m, per wall, animated, clean edge by shader discard; outer walls never fade from inside (`card.js` 700-770, 840-930; `CUT = {near 2.6, ghost .9, h 1.25}`) | None. Floor cut at `floor.cut` and "whole walls" (H) only | A, plus B for the upper-part split | #48. Shader (`cutAmount`, `uCutLow`) ports; the builder's `upper` split already exists in HS. |
| Near fade: walls within 2.6 m of the camera dither away | None | A | #48. |
| Pins: tap to keep a wall (`uCutPin`) | None | A | #48 (optional). |
| Taps pass through what is gone (`cutAmount` in JS) | None | A | #48. Needed so a hidden wall is not picked. |
| `dropInnerFloorFaces` (`card.js` 770-) | Not needed: HS builds floors itself | C | |

### Catalogue, export, info

| Feature | HS | Port | Notes |
|---|---|---|---|
| Kenney kit, search, room groups, thumbnails (`catalog.js`) | Better: `catalogue.ts`, `library.ts`, `thumbs.ts` | C | |
| Drawing export: A4/A3, 1:50-1:500, chains of dimensions, furniture outlines, grid, units, print (`export.js` 34-395) | Good: `src/export/drawing.ts`, PDF/SVG/PNG, layers, title block, north arrow | A | #51 is open. Gaps to check: `furnitureOutlines` hull (l.34-160), `grid`, `units` mm. |
| Door, window and floor info panels with properties and links, build-up layers (`info.js`) | Yes: `element-info.ts`. Build-up #37 open | B | #37. The lifting-apart logic in `info.js` reads the scene only. |
| Room view, kiosk, poster, replay, alarm, energy, weather panels | None | C | Card features, not editor. |

## 3. The look: exact settings from the old card

Renderer (`card.js:1461-1475`): `WebGLRenderer({antialias: !low, alpha: true, powerPreference: 'high-performance'})`, `outputColorSpace = SRGBColorSpace`, `toneMapping = ACESFilmicToneMapping`, `toneMappingExposure = 1.0` (0.55 in the power overlay), `shadowMap.type = PCFSoftShadowMap`, `shadowMap.autoUpdate = false` (updated when the scene changes). Pixel ratio `min(dpr, 2)`.

Lights (`card.js:1500-1520`, daylight scaling at 3890-3910):
- `PMREMGenerator.fromScene(new RoomEnvironment(), 0.04)` as `scene.environment`; `environmentIntensity = 0.01 + 0.17 * day²`. Not on a low-quality device.
- `HemisphereLight(0xdfeaff, 0x8a8478, 0.9)`. At full day its sky colour is about (0.9, 0.93, 1.0) and its intensity `(0.3 + 0.7·day) · 0.85`.
- Sun `DirectionalLight(0xfff2e0, 3)`, shadow map 2048², `bias -0.0005`, `normalBias 0.03`, shadow camera ±16 m, near 1, far 80.
- Fill `DirectionalLight(0xdfe8ff)` at 0.9 · day, from the side away from the sun.
- HS now: no tone mapping, no environment, `HemisphereLight('#ffffff', '#b7aba0', 1.85)`, sun `#fff6ea` at 1.45, shadow camera ±30, `bias -0.0004`, `normalBias 0.04`. A flat lit look compared with the card. Because HS has no tone mapping, a port must retune intensities (ACES darkens). Start from the card's values and compare screenshots.

Ambient occlusion (`card.js:4894-4960`): `GTAOPass` with half-float render target (4 samples) and a depth texture. `radius 0.35`, `distanceExponent 1`, `thickness 0.3`, `scale 1.3`, `samples 24`, `distanceFallOff 1`. Denoiser: `lumaPhi 10`, `depthPhi 2`, `normalPhi 1`, `radius 4`, `rings 2`, `samples 24`. `blendIntensity 1`. Two shader patches are needed: `aoTrust()` (no occlusion on faces seen edge-on or things one or two pixels wide; floor 0.3) and a fixed denoiser rotation matrix (`mat2(n.x, -n.y, n.y, n.x)`; r170 has it wrong). `OutputPass` is patched so half-transparent pixels do not glow. It is dropped in plan view and on low quality.

Outlines and selection: none by post-process. Selection is a `Box3Helper 0x4fc3f7`, the gizmo's footprint quads `0x4fc3f7` at 0.95, ring white at 0.75 (hot `0x4fc3f7`). Guides `0xe040fb`, snap dots `0x4fc3f7`, dimensions `0xffc107`. All overlay materials: `depthTest false`, `toneMapped false`, `renderOrder 3`.

Colours and type: plan `INK 0x30353d`, `PAPER 0xf1efe9`; grid line `0x16222e`; drawings use `INK #1d1d1f`, `THIN #555`, `FURN #8a8a8a`, font "Helvetica Neue, Helvetica, Arial" (`export.js:28`). On-screen text uses HA's body font, tabular figures, 11-13 px, 600 weight. Labels are dark pills `rgba(10,14,20,.78-.86)` with a white 600 number, 8-9 px radius, and a soft shadow `0 1px 3px rgba(0,0,0,.35)`.

Camera: `PerspectiveCamera(25°)` (narrow, almost isometric) vs HS's 45°. Orbit: `zoomToCursor`, `minDistance 2.5`, `maxDistance 80`, `maxPolarAngle 1.5`, `rotateSpeed 0.6`, `zoomSpeed 1.2`. Plan: ortho, `minZoom 0.35`, `maxZoom 14`, camera 40 m up. The 25° field of view is much of why the old view feels calm; it is a one-line test in `viewport.ts:97`.

## 4. Recommended order

| # | Port | Effort | Status |
|---|---|---|---|
| 1 | Look: ACES + environment + light values + 25° fov option (A) | 0.5 day | new #52 |
| 2 | Plan style: ink/paper, dashed swing, label sizes (A) | 0.5 day | new #53 |
| 3 | Wall cutaway and near fade shaders (A + B) | 2-3 days | #48 in progress |
| 4 | Wall snapping fixes, using the old extension rays as a reference | 1 day | #46 |
| 5 | Moving doors | 0.5 day | #49 |
| 6 | Material patterns, from the canvas generators in `card.js:174-300` | 1-2 days | #50 |
| 7 | Drawing export parity (hull outlines, grid, mm) | 1 day | #51 |
| 8 | Site mode in the normal editor | 2 days | #45 |
| 9 | Adaptive grid shader | 0.5 day | new #54 |
| 10 | Plan glide | 0.25 day | new #55 |
| 11 | GTAO (optional toggle) | 1 day | new #56 |
| 12 | User dimensions on the plan | 1-2 days | new #57 |
| 13 | Recent colours, changes list, touch gestures | 0.5-1 day each | new #58, #59, #60 |

Not worth taking: the edit store and register, `apply-edits`, the shader "gone" walls for edited walls, HA to-do notes, weather/sky, game mode, card panels, the old catalogue (HS's is better), the old snapping (HS's is better).
