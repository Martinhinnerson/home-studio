# Buildings at any angle (#603)

A plot can hold several buildings. A detached building is one or more floors with `building: <name>`
(docs/format.md). Today all of them share the site's x and y, so a building can only stand square to the
main house: rooms, stairs, floor openings and roofs are axis-aligned rectangles in `src/core/spec.ts`.
Tried with a cottage whose walls were written at 336 degrees: the walls were right, but the gable roof was
made over their bounding box, straight along x and y.

## Decision

A detached building may have a **frame**: where its own [0, 0] lies on the site and how far it is turned.

```yaml
buildings:
  - {name: Cottage 1, at: [14.2, -6.5], rot: -24}
floors:
  - {id: main, z: 0, walls: [...]}
  - {id: cottage, building: Cottage 1, z: 0.4, walls: [...]}     # straight, in the cottage's own metres
```

- `site = at + R(rot) · own`, `rot` in degrees counter-clockwise, as for furniture. `at` is `[0, 0]` and
  `rot` 0 when left out, so a building without an entry is where it is today.
- Everything on its floors, and the roofs that rest on them, is written in the building's own coordinates,
  also directions (`low: s`, `opens: n`, `against`). Every tool, rectangle and measurement keeps working, and a
  confirmed measurement never changes when a building is moved or turned.
- Heights stay the site's: `z` is not part of the frame, so `building.settle`, storeys and the roof level
  work as they do.
- The main house has no frame: it is what the site is measured from. An entry whose name no floor uses, a
  name given twice, or a key it does not know is an error.
- **A file without `buildings:` reads and builds byte for byte as now.** Nothing is migrated.

Why a translation and not only an angle about a point: moving or copying a building is then one pair of
numbers, and a template or another house file can be placed as it is written (#602).

Rejected: writing turned coordinates. Roofs, dormers, stairs, rooms and floor openings would each need an
angled form, every editor tool would work at an odd angle, and lengths would be rounded at each turn.

## In the code

`src/core/frame.ts`, pure: `Frame {at, rot}`, `frameOf(house, floor)`, `toSite(frame, p)`, `toOwn(frame, p)`,
`turned(frame, degrees)` for a direction, `ringToSite(frame, rect | polygon)`, `sameFrame(a, b)`.

The normalized house keeps a floor's numbers in its own coordinates and adds `floor.frame` (absent without an
entry). A `Rect` cannot be turned, so turning them in `normalize` is not possible. The danger is a place that
meets the site and forgets the frame. Three guards:

1. **Two written forms, one result.** Take a house with a detached building. Form A has the building's
   numbers moved by (dx, dy) and turned by 90 degrees (the rewriting `building.move` and `building.turn`, #601).
   Form B has the original numbers and a frame `at`/`rot: 90`. For every output in the table below, A and B must
   agree within 1 mm, whatever the output is. One table-driven test, one row per output. It needs no knowledge
   of what the output should look like, and a place that forgets the frame fails at once.
2. **Not yet is said, never drawn wrong.** Until its slice is done, a place in the table refuses, or leaves the
   building out with a warning naming it. `check` lists them.
3. An angle of 336 degrees is checked by eye and by a few exact points (a wall's corner, the ridge's ends, a
   stair's foot, a lamp), since form A cannot write it.

## Where a building meets the site

| Place | What it needs | Slice |
|---|---|---|
| `schema`, `normalize`, `validate`, unknown keys, `inspect` | read, check and list the frame | 1 |
| `build.ts`: the floors' root nodes, GLB | the frame on the floor's root node; its roofs, canopy posts and chimneys under that floor, not under the main house's base floor | 1 |
| `geom/roof.ts` | works in the floor's own coordinates; `against` and valleys only between roofs of one building | 1 |
| `geom/settle.ts`, `ops/building.ts` (settle, pad), `ops/terrain` | highest ground under the turned footprint; the pad as a turned ring | 1 |
| `geom/site.ts`, `site-features.ts`, `site-shape.ts`, `terrain-mesh.ts` | the hole in lawns and ground is the turned outline; plinth down to the ground along it | 1 |
| `app/plan-site.ts`, `plan-outbuild.ts`, `selection-set.ts` | the turned footprint, its picking and its name | 1 |
| `export/twin.ts` | `floors[k].frame`, additive; positions stay in the building's own coordinates | 2 |
| `viewer/**` | turns the twin's points, room shapes and walls once, when it reads it; camera and room views follow; lifts and the exploded view only move up | 2 |
| editor `viewport.ts`, `overlay.ts`, tools, `split-companion.ts` | see below | 3 |
| `geom/planting.ts`, `setbacks.ts`, `runoff-barriers.ts`, `terrain-profile.ts`, `foundation.ts`, `core/spatial-filter.ts`, `core/inspect/**`, `cli/query` | footprints and points on the site | 4 |
| `core/sun-table.ts`, `geom/light-blocking.ts`, `spatial-filter.ts` (west-facing) | a wall's direction plus `rot` | 4 |
| `export/ifc.ts` | the building's placement (one IfcBuilding each: #604) | 5 |
| `export/dxf.ts`, `drawing.ts`, `section.ts`, `elevation.ts`, `parcel-plan.ts`, `handbook.ts` | site pages turned; a floor's own page square to the building with its own north arrow; a section line taken into each building's coordinates | 5 |
| `geom/cut-fill.ts`, `runoff.ts`, `core/geo.ts` | read the ground only: nothing to do beyond the footprints above | - |

## The editor

A floor of a turned building is drawn **square to the screen** in the plan, with the north arrow turned, and
the garden and other buildings round it at an angle. That is how a person draws it on paper.

- While a floor or roof level of a turned building is open, the *model* is turned the other way
  (`Viewport.placeModel`), so the viewport's coordinates are the building's own. The tools need no change; the garden and
  the other buildings stand round it at an angle and cannot be picked there. A saved view keeps its place on the site.
- The Site level shows everything where it stands.
- Guides, the grid and snapping work in the building's own coordinates. Points of another building or of the garden can
  be snapped to after `toOwn`.
- In the Site level a selected building gets a handle to turn it: steps of 15 degrees, free with Alt, or a typed angle.

## Commands

- `building.place {building, at?, rot?}` writes the entry. `rot` alone turns about the middle of the base
  floor's footprint and works out `at`, so nobody has to.
- `building.move`, `copy` and `turn` (#601) rewrite numbers for a building without an entry. With an entry they
  change only `at` and `rot`. `building.turn` with another angle than a quarter turn makes the entry instead
  of refusing. The rewriting stays: it keeps files without `buildings:` simple, and guard 1 needs it.
- `building.set` renames the entry too, and `building.delete` removes it. Taking a floor out of a framed
  building (`building: null`) is refused: its numbers would mean another place.
- Saved views, notes, guides and dimensions on a framed floor are in its own coordinates; those on the Site level in
  the site's. Things in the garden stay where they are when a building moves.

## Slices

1. Format, `frame.ts`, the builder, the ground under it, the site plan, `building.place`. The other rows say "not yet".
   Done when a cottage at 336 degrees with a gable roof, stairs and furniture is right in the editor's 3D view and the site plan,
   and guard 1 passes for GLB geometry, ground and site plan.
2. The twin and the viewer: Render shows it, lamps and labels are in place, and a room's view looks into the room.
3. Editing its floors square to the screen, the turning handle in the Site level, the split view.
4. Checks and figures: setbacks, planting, run-off, sun, spatial questions.
5. Exports: IFC, DXF, drawings, sections, handbook. The section turns its line into each building's coordinates; IFC places the storeys.

Each slice removes its "not yet" and adds its rows to guard 1. Slice 1 needs #601's rewriting for guard 1; 2 meets
#597 in `src/viewer/core.ts`; 5 goes with #604.

## Open questions

- Two turned buildings joined by a shared wall or a roof are not covered. They are one building with angled walls today, and
  its roofs stay straight.
- A building's own `z` in the frame (for a template written with its floor at 0) is left out: `building.settle` does that job.
