# Terrain: research, design and breakdown (#114)

Status: the owner answered the open questions on 2026-12-22 (section 5), and the breakdown is filed as tasks with the label `terrain` (section 4). #114 stays open as the umbrella. Low priority.

The owner's request: model terrain more advanced (slopes, terrain lines) and let houses sit at given heights in it. Look at how Live Home 3D does it, research first and break the work down.

## 1. Research: how other tools do it

### Live Home 3D (the model the owner named)

- **A terrain is an outline on the Site level.** Terrain Rect or Terrain Poly draws it in the 2D plan; it starts flat. Each outline corner has its own *Point Elevation*, so giving two opposite corners different heights makes a plain slope. Setting every corner to one height makes a platform. ([custom terrain][lh-custom], [how-to article][lh-howto])
- **Heights in between are interpolated.** You set a few heights and the app fills in the rest. ([editing elevation][lh-elev])
- **Elevation tools** draw *inside* the outline, and their effects stay inside it ([editing elevation][lh-elev], [Elevation Line tool][lh-line]):
  - *Elevation Line* draws straight segments and *Elevation Spline* draws freehand. Each line is a contour (isoline): every point on it has one elevation. A closed line makes a plateau, and an open line is drawn dashed. Lines have handles to drag, right-click to add or delete a point, and a curvature handle per segment. Each line has a label showing its height.
  - *Elevation Point*: one height at one spot. On its own it makes a pyramid-like peak, which suggests the surface is built as triangles between the given points rather than smoothed (a faceted surface).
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
2. **Contour lines are the main tool. Closed lines are plateaus, points are peaks.** Live Home 3D and SketchUp build triangles between the controls (faceted); home-studio will use a smooth surface instead (owner decision, section 5).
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

- The YAML file stays the source of truth, and the terrain is a few readable entries: spot heights and contour lines, never a stored grid.
- A house without `site.terrain` builds exactly as today, byte for byte. Terrain is opt-in.
- Every edit is a command with one undo step, and the CLI `edit` takes the same commands.
- Keep it simple: no earthwork maths, no automatic foundations. Sculpting brushes were added later (#246): a grid of offsets on top of the controls, docs/format.md, Sculpting.

### How terrain is stored

The owner chose contour lines from the start and a smooth surface. The terrain is made of controls that the surface passes through exactly:

```yaml
site:
  grade: -0.3
  plot: [-20, -15, 30, 25]
  terrain:
    corners: [0, 0, -1.2, -1.2]    # spot heights at the plot's SW, SE, NE, NW corners (default: none)
    points:                        # spot heights
      - {name: Knoll, at: [22, 18], h: 0.8}
    lines:                         # contour lines: every point on a line is at h
      - {name: Bank top, points: [[-20, 5], [-5, 6], [10, 4]], h: -0.4}
      - {name: Patio pad, points: [[2, -6], [9, -6], [9, -2], [2, -2]], closed: true, flat: true, h: 0}
    step: 0.5                      # grid spacing in metres (default 0.5)
    tension: 0.35                  # 0 smoothest (may overshoot) .. 1 tight (no overshoot, creases at lines)
```

- Heights are **above `site.grade`**, like feature `z` and ramp `levels`, so changing `grade` moves the garden and the terrain together.
- `corners` is a shortcut for four spot heights. A plain sloping lot is just `corners`.
- A **closed line** is a contour ring. With `flat: true` it is a **pad**: everything inside it is held at `h` (a patio, a house platform, a pool's surround).
- Ids follow the garden's pattern: an `id` or `site:terrain:<name>`, `site.terrain.lines[i]`, or an alias.
- Imported elevation data becomes controls of the same kind: contour lines and spot points (see Import below).

### The smooth surface: interpolation

| Option | Exact at controls | Smooth | Overshoot | Cost and simplicity | Verdict |
|---|---|---|---|---|---|
| TIN (Delaunay triangles) | Yes | No: facets and flat triangles between contours | None | Cheap | Rejected: the owner wants smooth. |
| Laplace (harmonic) relaxation on the grid, controls as fixed cells | Yes | Smooth between controls, but creases along every contour and a cone at a lone point | None: heights stay between the controls | A few lines; Gauss–Seidel | Good, but too tight. |
| Thin-plate spline / RBF (global) | Yes | Smoothest | Yes: false bumps above the top contour and dips below the bottom one | A dense solve with thousands of line samples, O(n³), or a fast multipole method | Rejected: overshoot and cost. |
| Natural neighbour (Sibson) | Yes | C1 except at the data | None | Needs Voronoi; with contour-only data it terraces (neighbours lie on the same line) | Rejected: terracing and complexity. |
| **Continuous-curvature spline in tension on a grid** (Smith & Wessel 1990; GMT `surface`) | Yes (controls are fixed cells) | Yes | Controlled by `tension` | An iterative finite-difference solve, coarse to fine; the same grid the mesh needs | **Chosen.** |

**Chosen: a spline in tension on a regular grid.** The surface solves (1 − t)·∇⁴h + t·∇²h = 0 between the controls ([GMT surface][gmt-surface]).
- t = 0 is a thin plate: the smoothest, but it can overshoot.
- t = 1 is Laplace: no overshoot, but it creases.
- The default t = 0.35 is GMT's advice for steep topography. It is smooth and stays close to the controls without false hills.
- It honours every contour and point exactly, because their grid cells are fixed.
- It is local and predictable: moving a line changes the ground near it most.
- It degrades gracefully: with only `corners` it gives a smooth slope.

**How it is solved:**
1. **Rasterise the controls onto the grid.** Lines are densified to `step / 2`. Each sample fixes its nearest node, weighted bilinearly onto the 4 nodes round it, so a line between nodes still holds.
2. **Solve coarse to fine.** Start on a 4·step grid and refine twice, using successive over-relaxation (factor about 1.4) on the 13-point stencil until the change is under 1 mm.
3. **Read heights.** `groundAt(x, y)` is bicubic on the solved grid. The mesh vertices are the grid nodes themselves.

**Cost.** A 50 × 40 m plot at 0.5 m is 8,000 nodes. Coarse to fine converges in a few hundred sweeps, about 10–30 ms in the build worker. After an edit, re-solve from the last solution (warm start), so dragging a handle stays interactive. The card never solves: it gets the solved grid.

**Flat pads stay flat.** Every node inside a closed line with `flat: true` is fixed at `h`, not just its outline. So the interior cannot bulge, and the surface leaves the pad smoothly outward. A pad reaches only its **bank** (#730): the ground is solved first without the pads and retaining walls, then with them, every node farther than a bank from all of them held at that first surface. The bank is 5 × the pad's (or wall's) rise over the ground without them (an average slope of 1:5, steepest about 1:3.3, so a pad's own bank stays under the 1:2 at which walls are suggested), at least 2 m. Retaining walls are left out of the first surface because they hold up a pad's edge: alone, the spline would carry their upper side over the plot the same way. So a pad on a plot with no other heights is a local rise with a smooth bank, and the rest of the garden stays at grade; cut and fill is the pad and its bank, not the whole plot. This is SketchUp's Stamp and Chief's flat region. Ponds, pools, decks and terraces with a fixed level can pin their outline the same way, so the ground meets them cleanly.

**Hard edges stay sharp.** A retaining wall is a **breakline**:
- Its line carries two heights, the upper side and the lower side.
- The nodes on each side, within one cell, are fixed to their side's height.
- The stencil does not couple across the line: neighbour links that cross it are cut, as if each side were a separate sheet.

The surface is then smooth on each side and steps at the wall, and the wall's mesh fills the step. A crisp bank top without a wall works the same way with equal heights on both sides: the links are cut for the curvature term only, so the slope may change sharply there.

### How things sit on or cut into the terrain

One read function, `groundAt(x, y)` in a new `src/geom/terrain.ts`, used by the builder, the editor and (from the solved grid) the card. With no terrain it returns `grade`.

| Thing | Rule |
|---|---|
| **Buildings** (the house and detached ones) | **Decided:** they keep their absolute floor `z`. The terrain is cut out under the lowest floor's footprint, and the façade or plinth runs down to the lowest ground along each wall. Soil against a wall that is higher than the floor reads as a walk-out basement. |
| **Placing a building at a height** | A floor's `z`, as now. Helpers: `building.add` defaults `z` to the highest ground under its rectangle; `building.settle` and a "Sit on ground" button set it so. A pad (a flat closed line) round a house makes the ground level round it. |
| **Flat features** (lawn, path, road, driveway, paving, bed, kerb, edging) | **Decided:** they follow the ground, at their layer offset plus `z`. |
| **Fences, hedges, garden walls, rails** | **Decided:** they follow the ground. Posts stand on it, and panels and hedges are raked along it. |
| **Deck, terrace** | The top is flat at the highest ground under the outline plus `height` (or at a floor's level with `level`, as now). The sides run down to the ground. |
| **Ponds** (`water`) | The surface is at the lowest ground on the outline plus `z`. Cut out of the terrain, `depth` below that. A lake, or a pond without a rim of stones, has a shore (#838, `src/geom/shore.ts`): from the ground at the outline a bank goes down under the water on the water's side, at the ground's own slope (between 0.45 and 1 m per metre, at most 2.5 m wide, so a high drop is steeper and stone all the way), a little uneven, with a thin foot of wet earth at the water. It stays upright within 0.8 m of a retaining wall. A pond with a rim keeps its sides. The solved ground, contours, cut and fill and the plan are unchanged. |
| **Pools** (new) | A rectangle or polygon with straight walls, a flat floor at `depth`, coping (`rim`) and optional steps. The water and coping are at a fixed level, which pins the ground round its outline as a pad. Cut out of the terrain. |
| **Retaining walls** (new) | A garden `wall` feature with `retain: {upper, lower}` (heights above grade on its left and right, looking along it). It is a breakline in the solve. The wall runs from the lower ground to the upper height plus its `height` (a parapet, default 0) with coping. |
| **Ramps** | `levels` above grade, cut out of the terrain, as now. The walls' height is measured from the ground beside them, which is now the terrain. A ramp's outer edge can act as a breakline like a retaining wall. |
| **Garden things, canopy posts** | Their base is the ground at their spot plus `z` / `base`. |

`z` keeps meaning "above the ground here". With flat terrain that is the same as "above grade" today.

### Existing houses

No `site.terrain` means flat. The builder keeps the current box and `areaMinus` path, twin.json gets no new keys, and old cards see nothing new. A test builds every example and fixture with and without an empty terrain and compares the output.

### Building the mesh (three.js)

- **Mesh.** One vertex per grid node, two triangles per cell. Cells that touch a hole are clipped: take the plot minus the holes (buildings, basements, ponds, pools, ramps) with `areaMinus`, intersect with the cell, triangulate (`triangulate.ts`), and lift each vertex with `groundAt`. Normals come from the grid's central differences, so shading is smooth. UVs are world-space, as now.
- **Breaklines.** Cells crossed by a retaining wall are split along it, and each side takes its own sheet's heights, so the step is clean.
- **Size.** About 16k triangles for a 50 × 40 m plot. Use `step` 1.0 for large plots, or an automatic coarsening far from any control (later, if needed).
- **Draped features.** Their polygons go through the same cell clipping and are lifted by their layer offset.
- **The plot's edge** gets a skirt down to the slab's bottom in the editor. The card continues the land instead (below).

### Editing tools

**Site mode, plan view:**
- *Contours:* thin iso-lines every 0.25 or 0.5 m, from marching squares on the grid, labelled every 1 m. A "relief" layer toggle adds faint hypsometric shading.
- A *height readout* at the cursor.
- *Terrain* tools next to Paths, Fences and Areas:
  - **Point**: click to place, with a height field.
  - **Contour line**: click points, Enter ends it. Closing it on the first point makes a ring.
  - **Pad**: draw a closed line that is flat inside.
  - **Plot corners and slope**: four corner fields in the House tab under Site, and a "falls X m towards the south" helper.

  The usual handles apply: drag a vertex, click it and press Delete to remove it, click a + to add one (with Select; Alt-click in both tools). Each tool's change is one command and one undo step. Selecting a point or line opens its inspector (name, height, closed, flat).
- A *Retaining wall* option in the Fences tool sets the upper and lower heights.
- *Sit on ground* button on a selected building. It also warns when soil covers a door threshold or window sill.

**3D view:**
- The site tools and the move tool pick on the terrain mesh (a raycast, falling back to `groundAt`) instead of the flat `siteZ` plane.
- Later: drag a point's or line's handle vertically with a modifier key.

**Commands** (in src/core/ops/terrain.ts, `edit --help`):

| Command | What it does |
|---|---|
| `terrain.set {corners, step, tension}` | Null removes a key. |
| `terrain.point.add {at, h, name, id, as}`, `terrain.point.set`, `terrain.point.delete` | Spot heights. |
| `terrain.line.add {points, h, closed, flat, name, id, as}`, `terrain.line.set`, `terrain.line.delete` | Contour lines and pads. |
| `building.settle {building, clearance}` | Sets a building's lowest floor `z` to the ground under it, moving its other floors with it. |

Retaining walls and pools use `feature.add` / `feature.set` with their new keys.

The normalizer validates the terrain:
- every control lies inside the plot;
- lines have 2 or more points, and a closed line 3 or more without crossing itself;
- warnings for lines at different heights that cross or touch, and for controls under a building (which are ignored).

### Import of elevation data

Owner decision: wanted soon. No network fetch: the user downloads a file from their survey or mapping agency and imports it with the CLI.

In the editor (#385): **Bring in heights from a file…** under Ground in the House tab at the Site level, and in Ctrl/⌘+K. It and the command below share `src/io/heights-file.ts` (reading) and `src/io/heights-place.ts` (placing, thinning, writing).

Command: `home-studio terrain import house.yaml <file> [--units m|mm|cm|ft] [--crs EPSG:3006] [--interval 0.25] [--field elev] [--datum h | --zero h] [--dry | --write] [--replace]`

Without `--origin` the file is placed by the house's survey points (`site.registration`):
- **Position, rotation, units.** Through the same fit as `import-parcel`. The unit is the survey points', unless the file only reaches the plot in another; a GeoTIFF says metres itself. A file in another coordinate system than the points is converted when both are known (`site.registration.crs`, and the file's own or `--crs`): each height's position on its own, as a grid in one projection is no straight grid in another. Else both must be the same. See [format.md](format.md#survey-points).
- **Height.** A file's height H becomes `h = H - zero - site.grade`, where `zero` is the height above the sea of the house's zero: the registration's `datum`, else the points' own heights. Else `site.datum` (#765). Without any, give `--datum` (the height above the sea of the **garden's level**, `site.grade`) or `--zero` (that of the house's zero); a height given is kept in `site.datum` unless the survey points have one, which wins. The op `terrain.import` does the same from a batch (format.md). The editor asks for the house's zero instead, says where the ground at the house then lands, and stores the height as `site.registration.datum` for the next file.
- **Clipping.** To `site.plot`. The file is read a little past it so that lines reach the edge. A plot that only followed the walls is written down, since every control must stay inside it.
- **Thinning.** Heights finer than the ground's grid are averaged. Contour lines come at the finest of 0.1, 0.2, 0.25, 0.5, 1, 2, 5 … m that gives at most 40 levels, 100 lines and spots, and 4096 vertices; a noisy survey is evened out first. Spot heights mark tops, hollows and places without a line. Lines at different heights are kept 1.5 grid cells apart: closer, they pull the ground past both.
- **No data** is never a height. The part of the plot without any is said and left to the solver.
- **What is there.** Controls with `source: import` are replaced (the command asks for `--replace`). Corners, points, lines and sculpting made by hand stay, and new controls keep two cells from them, from flat pads, pools, retaining walls and ramps (their width, #798), and from the outlines and garden features `site.terrain.import` names (`exclude`, `keep_clear`; every later import honours them). The editor can remove them when asked; flat pads always stay. Moving an imported control or changing its height drops its `source`: it is then the person's own.

With `--origin E,N [--rotate deg]` the file is placed by hand, as before:
- `--origin` is where the house's (0, 0) lies in the file's coordinates.
- `--rotate` is how far the house's x axis is turned counterclockwise from east.
- `--datum` is the survey elevation that equals `site.grade` (the garden's level, not the house's zero; `--zero` gives that). It defaults to `site.datum` when the house has it, else the interpolated grid height at the house origin, or the height of the closest GeoJSON feature. Supply `--datum` when the grid has missing data at the origin.
- Grids use marching squares at `--interval` (0.25 m by default), simplify contours to 5 cm, and keep spot heights at local peaks and pits. Too many are refused, not thinned.

Supported formats, at most 64 MB and 10 million heights:
- **ESRI ASCII grid** (`.asc`). Row one is north, and the header may locate the lower-left cell by its corner or centre.
- **GeoTIFF** (`.tif`, `.tiff`). North-up classic TIFF with one integer or floating-point band in a metric projected CRS, stored uncompressed or with LZW or Deflate, in strips or tiles. A file that also holds smaller copies (overviews) or masks is read at its full resolution.
- **Contour GeoJSON** (`.geojson`, `.json`). A FeatureCollection of LineStrings and Points, each with a numeric elevation property (`elev`, or `--field`). Placed by the survey points, other usual names (`elevation`, `height`, `hojd` …), a third coordinate and the Multi shapes are taken too, and other shapes left out.

A dry run is the default and prints what would be added as JSON. `--write` writes it.

### Viewer and card

- **twin.json.** `site.terrain` is added only when there is terrain:
  - `{x0, y0, step, nx, ny, h: [...]}`, the solved grid in cm integers, resampled to 1 m (a 50 × 40 m plot is about 2,000 numbers, roughly 8 KB);
  - `edge`: the outward slope along each side.

  This is an additive key, so `VIEWER_API` stays the same. Document it in docs/viewer-contract.md.
- **`groundAt(x, z)`.** `siteFrom` gains it: bilinear on the grid inside the plot, else `grade`. Replace the flat-ground assumptions with it:
  - rain and snow bottoms, and drift;
  - the snowman spot finder;
  - the heights of birds, flies and the sleigh, measured from the ground there;
  - the grid cable's entry;
  - the basement soil cutaway (`_soil`).
- **Land past the plot continues the slope** (owner decision). `_surround` builds the land beyond the plot as a ring mesh instead of a flat plane:
  - Each ring vertex at distance d outside the plot edge gets h = h_edge + s·d·e^(−d/L).
  - h_edge and the outward slope s are the plot edge's height and gradient there; s is capped at 30 %.
  - L is about 40 m, so the slope runs on naturally near the plot and levels out towards the horizon, where the land melts into the sky as now. Corners blend the two sides.
  - A street that crosses the plot follows the same rule along its length.
  - Street detection keys on material and on lying on the ground, not on flatness.
- **Card floor views.** Terrain on the base floor's objects must hide and show correctly in floor and cutaway views. Terrain above a floor's cut height near a basement is clipped like the soil today.

## 4. Breakdown

The breakdown is filed as tasks with the label `terrain`; #114 stays open as the umbrella. ★ marks the minimal first step: a smooth terrain from corners, points and contour lines, with the house sitting in it.

| Row (task) | Task | Size | Depends on (rows) |
|---|---|---|---|
| 1 ★ (#151) | Terrain format, contour lines and the smooth solver | M | — |
| 2 ★ (#152) | Sloped ground mesh, with buildings cut out and the façade down to the ground | M | 1 |
| 3 (#153) | Plan view: contours, controls and a height readout | M | 1 |
| 4 (#154) | Site tools: Point, Contour line, Pad, plot corners | M | 1, 3 |
| 5 (#155) | Garden on the terrain | M | 2 |
| 6 (#156) | Ramps on the terrain | S | 2 |
| 7 (#157) | 3D picking on the terrain | S | 2 |
| 8 (#158) | Buildings and the ground | S | 1, 2 |
| 9 (#159) | Card: terrain grid in twin.json, `groundAt`, slope continues past the plot | M | 2 |
| 10 (#160) | Retaining walls as breaklines | M | 1, 2, 5 |
| 11 (#161) | Pools | M | 2, 5 |
| 12 (#162) | Import elevation data (ASCII grid, GeoTIFF, contour GeoJSON) | M | 1 |
| 13 (#163) | Terrain docs and a sloped example house | S | 1, 2; grows with the rest |

Later, only if asked:
- lines that slope along their length (`h` per point);
- a vertical drag in 3D;
- a coarser grid far from controls;
- cut and fill volumes.

## 5. Decisions (owner, 2026-12-22)

1. **Contour lines from the start**, not only the corner slope. They are in task 1.
2. **Smooth, not faceted.** Hence the spline in tension above.
3. **Under buildings:** the terrain is cut away and the façade runs down to the ground, as recommended.
4. **Paths, lawns and fences follow the terrain automatically:** yes.
5. **The plot rectangle is the terrain's extent** for now.
6. **Pools, retaining walls and elevation-data import are wanted soon.** They are tasks 10–12.
7. **In the card the land past the plot continues the slope**, levelling out towards the horizon.

Still open, for later:
- the default grid `step` (0.5 m) and `tension` (0.35);
- whether `flat` closed lines should be the default for closed lines.

[gmt-surface]: https://docs.generic-mapping-tools.org/latest/surface.html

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
