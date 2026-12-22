# Terrain: research, design and breakdown (#114)

Status: proposal for the owner to decide on. Nothing here is built yet. Low priority.

The owner's request: model terrain more advanced (slopes, terrain lines) and let houses sit at given heights in it. Look at how Live Home 3D does it, research first and break the work down.

## 1. Research: how other tools do it

### Live Home 3D (the model the owner named)

- **A terrain is an outline on the Site level.** Terrain Rect or Terrain Poly draws it in the 2D plan; it starts flat. Each outline corner has its own *Point Elevation*, so giving two opposite corners different heights makes a plain slope. Setting every corner to one height makes a platform. ([custom terrain][lh-custom], [how-to article][lh-howto])
- **Heights in between are interpolated.** You set a few heights and the app fills in the rest. ([editing elevation][lh-elev])
- **Elevation tools** draw *inside* the outline, and their effects stay inside it ([editing elevation][lh-elev], [Elevation Line tool][lh-line]):
  - *Elevation Line* draws straight segments and *Elevation Spline* draws freehand. Each line is a contour (isoline): every point on it has one elevation. A closed line makes a plateau, and an open line is drawn dashed. Lines have handles to drag, right-click to add or delete a point, and a curvature handle per segment. Each line has a label showing its height.
  - *Elevation Point*: one height at one spot. On its own it makes a pyramid-like peak, which suggests the surface is built as triangles between the given points rather than smoothed.
  - The help advises against crossing isolines.
- **Pits.** *Pit Rect* and *Pit Poly* cut an area below ground to a *Bottom Level*: for pools, or garage access on a slope. A pool is a pit plus materials on its sides and a flat water surface. ([editing elevation][lh-elev], [how-to article][lh-howto])
- **Paths.** The Pathway tool lays paths with *Use Auto Elevations* on by default, so they follow the ground. Single path points can be given a height by hand. ([how-to article][lh-howto])
- **Buildings.** On the Site level the house is one solid block that you can move or rotate. For a house on a hill, the advice is to give the house an elevation and put a building block under it. There is no automatic foundation. ([site layer][lh-site], [how-to article][lh-howto])
- **Performance.** A *Smoothness* setting per terrain and line trades facets for speed, and shadows can be turned off on flat terrain. ([custom terrain][lh-custom])

### Others

- **Chief Architect / Home Designer.** These use a *terrain perimeter* plus *elevation lines*, *elevation points* and *elevation regions*. A region has "interior is flat" and suits level patios and pads. There are *terrain features* (driveways, sidewalks, beds, ponds) that follow the contours, with a thickness and a material. The program can level a pad under the house automatically (*Flatten Pad*, *Automatic* subfloor height). For a walk-out basement you turn that off and shape the slope with lines. Users find lines and regions more predictable than sparse points, which give odd shapes, and overlapping lines and regions at different heights cause trouble. ([HD features and regions][hd-features], [HD walk-out basement][hd-walkout], [Chief contour lines][ca-contour], [ChiefTalk on flat regions][ca-flat])
- **SketchUp Sandbox.** *From Contours* builds a TIN (triangulated irregular network) from contour lines at their heights. *From Scratch* builds a grid you sculpt. *Stamp* presses a flat shape (a house pad, a pool) into the terrain with a sloped transition round it. *Drape* projects lines (paths) onto the surface. ([SketchUp: creating terrain][su-terrain], [forum on Stamp and Drape][su-forum])
- **Sweet Home 3D** has no terrain in the core. A *Terrain Generator* plug-in turns selected rooms with point elevations into one furniture mesh, which is hard to edit afterwards. The developer's earlier advice was "a few very large triangles" round the house. ([plug-in thread][sh3d-plugin], [forum][sh3d-forum])
- **Cedreo.** Elevation points and elevation lines on the land, 0 by default. The lowest value is the reference level. Embankments and retaining walls are separate tools. ([Cedreo help][cedreo])
- **Planner 5D.** I found no documented terrain editor. Its landscape tools place items on flat ground.

### What to take from this

1. **Sparse controls, not sculpting.** Every tool stores a few heights (outline corners, points, contour lines) and interpolates the rest. That fits a YAML file well: a handful of readable entries instead of a big grid.
2. **Contour lines are the main tool. Closed lines are plateaus, points are peaks.** The surface is triangles between the controls, which is where Live Home 3D's pyramid comes from.
3. **Flat areas matter most for houses** (Chief's flat region, SketchUp's Stamp). In practice they are closed contour lines.
4. **Things on the ground follow it automatically** (Chief's features, Live Home 3D's auto elevations, SketchUp's Drape). Ponds, pools and ramps cut into it.
5. **No tool makes foundations automatically.** The building keeps its own height, and the terrain is shaped round it.

## 2. Current state in home-studio

- **One number for the ground.** `site.grade` (src/core/spec.ts `Site`) is the garden's level relative to z = 0. The ground plate (`buildGround` in src/geom/site.ts) is a flat 20 cm slab over `site.plot`, a rectangle. Its top is at `grade`, and it is cut out round the floors below the base floor (basement walls and rooms), ponds (`groundCuts`) and ramps (`rampCuts`), using `areaMinus` in src/geom/site-shape.ts.
- **Floors have absolute `z`.** A house "at a height" is already possible: its floors' `z` and `grade` together say how high the garden lies against the house. The base floor's façade runs down to `grade` as a plinth (src/geom/floor.ts, `plinth`, `zBot`). Detached buildings (`floor.building`, src/core/outbuild.ts) stack only among themselves, and `building.add` defaults `z` to the garden's level.
- **Everything outdoors measures from `grade`:**
  - garden features (`levels()` in src/geom/site-features.ts: `grade + z`, or a floor's level with `level`; lawns, paths and beds lie a few cm above it);
  - ponds (`depth` below their base);
  - ramps (`levels` above grade);
  - canopy posts (`base`);
  - garden things (`site.outdoor`, `zBase`);
  - the elevation readout (src/app/elevation.ts, "Above grade").
- **Editing.** The Site tools (src/app/tool-site.ts: Paths, Fences, Areas) draw on a flat plane at `vp.siteZ = grade` (src/app/main.ts, src/app/viewport.ts) in plan and 3D. Every change is a command (`feature.*`, `gate.*`, `ground.add`, `ramp.*`, `building.*`, `site.set`), with one undo step each, and the same commands run in `home-studio edit`. The inspector for the site is src/app/panel-site.ts.
- **Card and viewer.** twin.json's `site` carries `footprint`, `plot`, `grade`, `center`, `lift` and `outdoor_center` (`makeSite` in src/export/twin.ts). The viewer (src/viewer/core.ts, `siteFrom`) assumes flat ground at `grade` in many places:
  - where rain and snow stop and drift;
  - the spot finder for a snowman (`|y - grade| < 0.25`);
  - the heights of birds, flies and the sleigh;
  - the basement "soil" cutaway (`_soil`);
  - the grid cable's entry;
  - `_surround`, which carries the land on past the plot at the ground mesh's top and finds streets by their flatness.

  The ground mesh itself comes in the GLB with `role: ground`, and snow, frost and wet are painted on it by a shader, which works on any shape.

## 3. Design

### Principles

- The YAML file stays the source of truth, and the terrain is a few readable entries.
- A house without `site.terrain` builds exactly as today, byte for byte. Terrain is opt-in.
- Every edit is a command with one undo step, and the CLI `edit` takes the same commands.
- Keep it simple: no sculpting brushes, no earthwork maths, no automatic foundations.

### How terrain is stored

| Option | Pro | Con |
|---|---|---|
| **A. Slope by corner heights** (heights at the plot's 4 corners, bilinear in between) | Trivial: 4 numbers, no solver. Covers "the lot falls 1.5 m to the south". | No hills, hollows or plateaus. |
| **B. Control points and contour lines, as a TIN** (Delaunay triangles between all control vertices; lines are densified) | Like Live Home 3D, Chief and SketchUp From Contours. Readable YAML, exact at every control, never overshoots, and a closed line gives a flat plateau for free. | Facets show where controls are sparse. Needs a small Delaunay routine (~100 lines of Bowyer–Watson; no new dependency). |
| **C. Contours with a smooth (Laplace or thin-plate) fill on a grid** | Smoother look. | A point control makes a spike (Laplace) or an overshoot (thin-plate), and it needs an iterative solver. Harder to predict. |
| **D. A stored height grid** | The mesh is direct, and data can be imported. | Hundreds of numbers in the YAML, unreadable diffs, and hard to edit by command. Better as an import format later than as storage. |
| **E. Slope regions** (planes per polygon) | Explicit. | Seams between regions, and the regions must tile the plot. More concepts. |

**Recommended: A + B in one model.** The plot's corner heights are the frame (option A). Points and contour lines inside it refine the shape (option B). The interpolation is a TIN over the corners, extra plot-edge samples, the points and densified line vertices. With only corners it reduces to a plane, so step 1 needs no Delaunay at all.

Heights are **above `site.grade`**, like feature `z` and ramp `levels`, so changing `grade` moves the whole terrain with the garden.

```yaml
site:
  grade: -0.3
  plot: [-20, -15, 30, 25]
  terrain:
    corners: [0, 0, -1.2, -1.2]    # above grade at the plot's SW, SE, NE, NW corners (default 0: flat)
    points:                        # spot heights
      - {name: Knoll, at: [22, 18], h: 0.8}
    lines:                         # contour lines: every point on a line is at h
      - {name: Bank top, points: [[-20, 5], [-5, 6], [10, 4]], h: -0.4}
      - {name: Patio pad, points: [[2, -6], [9, -6], [9, -2], [2, -2]], closed: true, h: 0}   # closed: a flat plateau
    step: 0.5                      # mesh resolution in metres (default 0.5)
```

Ids follow the garden's pattern: an `id` or `site:terrain:<name>`, `site.terrain.points[i]`, or an alias.

Later, if wanted: `h` as a list (one per point, like ramp `levels`) for a line that slopes along its length, such as the top of a bank.

### How things sit on or cut into the terrain

One read function, `groundAt(x, y)` in a new `src/geom/terrain.ts`, used by the builder, the editor and (as a coarse grid) the card. With no terrain it returns `grade`.

| Thing | Rule |
|---|---|
| **Buildings** (the house and detached ones) | Keep their absolute floor `z`. The terrain is always cut out under the lowest floor's footprint, and the façade or plinth runs down to the lowest ground along each wall. Soil against a wall higher than the floor reads as a walk-out basement or a cut, with no new concept needed. A building is not moved by the terrain. |
| **Placing a building at a height** | Unchanged: a floor's `z`. Helpers: `building.add` defaults `z` to the highest ground under its rectangle, and a "Sit on ground" action sets it so. To make the ground flat round a house, draw a closed contour line (a pad) round it at its level. |
| **Flat features** (lawn, path, road, driveway, paving, bed, kerb, edging) | Follow the ground (drape) at their layer offset plus `z`, sampled on the terrain grid. |
| **Fences, hedges, garden walls, rails** | Posts stand on the ground. Panels and hedges follow it (raked, not stepped). |
| **Deck, terrace** | The top is flat at the highest ground under the outline plus `height` (or at a floor's level with `level`, as now). The sides run down to the ground. |
| **Ponds** (`water`) | The surface is at the lowest ground on the outline plus `z`. Cut out of the terrain, `depth` below that. This is Live Home 3D's pit. A pool is a pond with straight sides. |
| **Ramps** | Unchanged: `levels` above grade, cut out of the terrain. The walls' height is measured from the ground beside them, which is now the terrain. |
| **Garden things, canopy posts** | Their base is the ground at their spot plus `z` / `base`. |

`z` keeps meaning "above the ground here". With flat terrain that is the same as "above grade" today.

### Existing houses

No `site.terrain`, or all zeros, means flat. The builder keeps the current box and `areaMinus` path, twin.json gets no new keys, and old cards see nothing new. A test builds every example and fixture with and without an all-zero terrain and compares them.

### Building the mesh (three.js)

- **Height function.** Build the TIN once per build: corners, plot-edge samples every few metres, points, and line vertices densified to about `step`. A closed line's interior has no inner vertices, so its triangles are flat. `groundAt` finds the triangle (through a bucket grid) and interpolates.
- **Mesh.** Take the plot minus the holes (buildings, basements, ponds, ramps) with the existing `areaMinus`, clip each piece against a regular `step` grid, and triangulate each cell piece (`triangulate.ts`). Set z = `groundAt` at every vertex. Use world-space UVs as now. Give the edges of the plot a skirt down to the slab's bottom so the side of the terrain looks solid.
- **Size.** A 50 × 40 m plot at 0.5 m is 8,000 cells, about 16–20k triangles: cheap for the build worker and the card. Use smooth normals from the height grid. `step` 1.0 for large plots.
- **Features.** Draped features use the same cell clipping on their own polygons, then lift by their layer offset. This replaces today's flat `tops()` and `sweep` for the flat kinds only when terrain exists.

### Editing tools

**Site mode, plan view:**
- *Contours:* thin iso-lines every 0.25 or 0.5 m, from marching squares on the height grid, labelled every 1 m. A "relief" layer toggle adds faint hypsometric shading.
- A *height readout* at the cursor in the status bar.
- *Terrain* tools next to Paths, Fences and Areas:
  - **Point**: click to place, with a height field in the options bar.
  - **Contour line**: click points, Enter ends, and Enter on the first point closes it into a plateau. Height field.
  - **Plot corners**: four height fields in the inspector's House tab under Site, or a "Slope" helper that turns "falls X m towards the south" into corner heights.

  The usual handles apply: drag a vertex, Alt-click a vertex to remove it, Alt-click a segment to add one. Each tool's change is one command and one undo step. Selecting a point or line opens its inspector (name, height, closed).
- *Sit on ground* button on a selected detached building, or on the house's base floor in the floor inspector. It also warns when soil covers a door threshold or window sill.

**3D view:**
- The site tools pick on the terrain mesh (a raycast, falling back to `groundAt`) instead of the flat `siteZ` plane. Without terrain they behave as now.
- The move tool sets garden things on the ground.
- Later: drag a point's handle vertically with a modifier key to change its height.

**Commands** (in src/core/ops/terrain.ts, `edit --help`):

| Command | What it does |
|---|---|
| `terrain.set {corners, step}` | Null removes a key. |
| `terrain.point.add {at, h, name, id, as}`, `terrain.point.set`, `terrain.point.delete` | Spot heights. |
| `terrain.line.add {points, h, closed, name, id, as}`, `terrain.line.set`, `terrain.line.delete` | Contour lines. |
| `building.settle {building, clearance}` | Sets a building's lowest floor `z` to the highest ground under it plus the clearance, moving its other floors with it. |

The normalizer validates the terrain:
- every control lies inside the plot;
- lines have 2 or more points, and a closed line 3 or more without crossing itself;
- warnings for lines at different heights that cross, and for controls under a building (which are ignored).

### Viewer and card

- **twin.json.** `site.terrain` is added only when the terrain is not flat: a coarse grid of absolute heights, `{x0, y0, step: 1, nx, ny, h: [...]}` in cm integers (a 50 × 40 m plot is about 2,000 numbers, roughly 8 KB). This is an additive key, so `VIEWER_API` stays the same. Document it in docs/viewer-contract.md.
- **Viewer.** `siteFrom` gains `groundAt(x, z)` (bilinear on that grid, else `grade`). Replace the flat-ground assumptions with it:
  - rain and snow bottoms, and drift;
  - the snowman spot finder;
  - the heights of birds, flies and the sleigh, measured from the ground there;
  - the grid cable's entry;
  - the soil cutaway (`_soil`) height per cell.
- **Land past the plot.** `_surround` continues the land at each plot edge's height. A short sloped skirt is enough, and the "far" land stays flat at the edge mean. Street detection must allow slope, or a street can name its height.
- **Card floor views.** Check that the terrain on the base floor's objects hides and shows correctly in floor and cutaway views. Terrain above a floor's cut height near a basement must be clipped like the soil today.

## 4. Breakdown

Each task is independently useful and testable. ★ marks the minimal first step.

1. ★ **Terrain format and slope by corners (S).** Add `site.terrain` (`corners`, `step`) to spec.ts, normalize.ts, the schema and format.md. Add src/geom/terrain.ts with `groundAt` (bilinear for corners) and the commands `terrain.set` / `site.set`. Unit tests check that flat is identical and that `groundAt` is right. *Deps: none.*
2. ★ **Sloped ground mesh (M).** `buildGround` builds the cell-clipped height mesh with a plot-edge skirt when the terrain is not flat. Buildings' footprints are always cut out, and the façade or plinth runs down to the lowest ground along each wall. Check with preview images of a sloped fixture (test/fixtures). *Deps: 1.*
3. **Points and contour lines (M).** `terrain.points` and `terrain.lines` (closed = plateau) with the TIN (Bowyer–Watson with line densifying), plus `terrain.point.*` and `terrain.line.*` commands and validation. *Deps: 1, 2.*
4. **Garden on the terrain (M).** Lawns, paths, paving and beds drape. Fences, hedges and walls follow the ground. Decks, terraces and ponds use the rules above. Garden things and canopy posts stand on the ground. *Deps: 2 (3 for richer tests).*
5. **Ramps on the terrain (S).** Retaining walls' height is measured from the ground beside them, and ramps are cut out of the sloped mesh. *Deps: 2.*
6. **Plan view: contours and heights (M).** Marching-squares contour lines with labels, terrain points and lines drawn (solid when closed, dashed when open), a height readout at the cursor, and a relief layer. Includes the `preview --view plan --floor site` output. *Deps: 1 (3 for points and lines).*
7. **Site tools: Point, Contour line, Plot corners (M).** Drawing and handles like the existing Site tools, an inspector section for a selected point or line, a slope helper, and one undo step per change. Add a browser suite next to test/browser/site.ts. *Deps: 3, 6.*
8. **3D picking on the terrain (S).** Site tools, the move tool and outdoor placement use the terrain surface instead of the `siteZ` plane, and the elevation readout says "Above ground". *Deps: 2.*
9. **Buildings and the ground (S).** `building.add` defaults `z` to the ground, plus a `building.settle` command and a "Sit on ground" button. Warn when soil covers a door or window. Offer a "pad round this building" helper that adds a closed contour line with a margin. *Deps: 3.*
10. **Card and twin.json (M).** Add twin.json `site.terrain` (a coarse grid) and the viewer's `groundAt`. Replace the flat-ground assumptions listed above, including `_surround` and `_soil`. Update docs/viewer-contract.md and check the HA harness with a sloped example. *Deps: 2.*
11. **Docs and example (S).** Cover terrain in docs/format.md and docs/agent-guide.md, add a small sloped example house, and add a CLI `inspect` field for terrain. *Deps: 3–5, can grow with each task.*

Later, only if asked:
- lines that slope along their length (`h` per point);
- retaining walls as breaklines;
- pools with coping and steps;
- import from elevation data (CSV or GeoJSON of points or contours);
- a vertical drag in 3D;
- smoothing;
- cut and fill volumes.

Suggested order: 1 → 2 → 3 → 6 → 7, then 4, 5, 8, 9 and 10 in any order. Tasks 1 and 2 alone already give a sloped lot with the house sitting in it.

## 5. Open questions for the owner

1. **Is "slope by corner heights" enough as a first step**, with points and contour lines after it? Or are contour lines needed from the start?
2. **Faceted (TIN) or smooth?** The recommended TIN is exact and predictable, but it shows gentle facets where controls are sparse, like Live Home 3D's pyramid from one point. Is that fine?
3. **Heights relative to `site.grade`** (recommended, so moving `grade` moves the garden and terrain together), **or absolute** (the same zero as the floors)?
4. **Under buildings:** cut the terrain and run the façade down to it (recommended, simple), or automatically flatten a pad round every building?
5. **Should garden features follow the terrain automatically** (recommended), or stay flat unless asked?
6. **Is the plot rectangle enough** as the terrain's extent, or are several terrain outlines (polygons) needed, as in Live Home 3D?
7. **Are pools, retaining walls or import from real elevation data wanted soon**, or later?
8. **How should land past the plot look in the card** on a sloped lot: flat at the edge's height (simple), or continuing the slope?

[lh-custom]: https://www.livehome3d.com/support/lh3d-help/modeling-the-terrain-creating-a-custom-terrain
[lh-elev]: https://www.livehome3d.com/support/lh3d-help/modeling-the-terrain-editing-the-elevation
[lh-line]: https://www.livehome3d.com/support/lh3d-help/help-instructor-elevation-line-tool
[lh-howto]: https://www.livehome3d.com/useful-articles/how-to-make-terrain
[lh-site]: https://www.livehome3d.com/support/lh3d-help/modeling-the-terrain-introduction-to-the-site-layer-and-terrain
[hd-features]: https://homedesignersoftware.com/support/article/KB-00806/using-terrain-features-and-regions.html
[hd-walkout]: https://www.homedesignersoftware.com/support/article/KB-00718/modeling-a-sloping-terrain-for-a-walk-out-basement.html
[ca-contour]: https://chiefarchitect.com/support/article/KB-00590/generating-contour-lines-on-the-terrain.html
[ca-flat]: https://chieftalk.chiefarchitect.com/topic/12697-chief-terrible-at-terrain-completely-ignores-flat-interior-for-terrain-area
[su-terrain]: https://help.sketchup.com/en/sketchup/creating-terrain-scratch
[su-forum]: https://forums.sketchup.com/t/terrain-and-contours/205244
[sh3d-plugin]: https://sweethome3d.com/support/forum/viewthread_thread,10995
[sh3d-forum]: https://www.sweethome3d.com/support/forum/printthread_thread,3335_printall,yes
[cedreo]: https://help.cedreo.com/en/how-to-manage-natural-ground-elevation
