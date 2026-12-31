# The house file (format 1)

A house is one YAML (or JSON) file, `house.yaml`. home-studio builds it into a 3D model: in the editor in the browser, or on the command line. The editor writes your changes back into the same file and keeps its comments, key order and layout: only the lines an edit touches change.

Format 1 is a superset of the ha-home-studio house file, so a house written for ha-home-studio loads unchanged. What is new is listed under [Changes from the ha-home-studio house file](#changes-from-the-ha-home-studio-house-file).

Editors that read JSON Schema (VS Code with the YAML extension, for example) check and complete the file when it starts with
`# yaml-language-server: $schema=<path to>/schema/house.schema.json`. home-studio checks the file against the same schema.

`check` also warns about a furniture, device or outdoor thing whose `type` the builder does not have (and has no `model`), and about a key it does not know on a floor, wall, opening, door or room (`floors[0].heigt: 'heigt' is not a known key here; did you mean 'height'?`); `check --strict` fails on both. Keys starting with `_` are yours. The keys of things and lamps, stairs and the site are not checked this way.

`check`, `health`, `edit` (for what the batch changed) and the House tab also warn, never refuse, about two more things. A thing, wall or outdoor line far off the plot: more than half the plot's longer side outside it (at least 10 m), or, without a `plot`, more than twice the house's longer side outside the house (at least 30 m). Two floors of one building in the same height: a floor whose `z` is below the `z` + `height` of the floor under it, with rooms over each other in plan. Split levels side by side, detached buildings and a mezzanine (1.8 m to stand under and on it, covering less than three quarters of the floor below, openings not counted) are fine.

Keys marked *(viewer)* are not used to build the model: they are passed through to the viewer (the Home Assistant card) unchanged, which uses them to follow Home Assistant entities.

## Saved views

`views:` holds the saved cameras of the editor's Views panel, in list order (metres, house coordinates):
`{id, name, camera: {position: [x, y, z], target: [x, y, z], fov?, ortho?}, floor?, cutaway?, layers?, building?, travel?, hold?}`.
`building` (`whole`, `through`, `cut` or `off`) is how the building the home is in (`site.within`) is shown in the view;
without it the choice stays as it is. The editor saves it for a home in a building; showing the view does not change the
person's own choice in Show, which is back when a house is opened again.
`travel` and `hold` (0 to 60 seconds) time the editor's tour: the seconds to fly to this view from the one before
(default 3; `0` cuts) and to pause on it (default 1). A change of `floor` is always a cut, and a view reached by a
cut is shown for at least 1 s. The viewer and `paths:` ignore both. Walkthrough paths: docs/agent-guide.md.

## Sections

**A reference photo (#934).** A view can also name a photo taken from where its camera stands, to compare the model with:

- `photo: views/south.jpg`: a JPEG, PNG or WebP in the house's own folder, relative to the house file. An absolute path,
  a web address or a path or link that leads out of the folder is refused. The editor puts the photos it is given in `views/`.
- The photo's full height is what the view's `fov` shows, so set the camera and `fov` until the two agree. Not used by a
  plan view (`ortho`).
- A missing photo never stops the house from opening: comparing says that it is missing.
- **It stays with you.** Neither the picture nor its name is in what is published, the viewer's files, the house or draft
  kept in Home Assistant, exports, shared pages and views, handbooks, archives made for someone else, or what the editor's chat
  sends. A fetch from Home Assistant keeps the photos you have here. Your own copies do have it: the project folder,
  the copy in this browser, and an archive packed for yourself (`pack --private`).

`sections:` holds section cuts (A8): `{id, name?, from: [x, y], to: [x, y], look?: left|right, depth?}`. The cut is a
vertical plane along the line from `from` to `to`; `look` is the side seen, standing at `from` facing `to` (default
left); `depth` how far past the cut walls are drawn in view (default 4 m). `home-studio section <house> <id> [-o
f.svg|.pdf|.png] [--scale 1:50]` draws one on a sheet: earth, ramps, slabs, walls (cut through a window: under the sill
and over the head), roof, dormers and stair treads hatched; slabs open over stairwells and voids; a floor under the
roof with its sloping ceiling along the roof's underside and its knee walls ending under the slope; walls, stairs,
balustrades and dormers past the cut thin (their tops under a sloping ceiling following it), level marks and heights. `--from x,y --to x,y` draws a
cut not in the file. `home-studio elevation <house> <wall> [--face inner|outer|left|right]` draws one face of a wall
with its openings, finish bands, electrical points at their heights and things against it (footprint within 0.15 m of
the face; their `z` and height). Edit ops `section.add`, `section.set`, `section.delete`. `drawings --sections` adds each cut and the facades as pages;
`--elevations facades|inside|all|none|WALL[:FACE],...` chooses other walls (inside: the inner faces with points or
things against them). On the sheet a facade is named by the side it looks to ("North facade", when `site.geo` gives
north, else "Facade, top side" as on the plan) and an inner face by its room and wall ("Kitchen, east wall"); a
section says which way it looks. Ids are only for the command line.

**Facades** (#874): a whole side of a building seen straight on, drawn from the 3D model's own geometry with what is
behind left out: every floor, the roof whatever its type with dormers, chimneys, roof windows and gutters, doors and
windows, balconies, decks and railings at the walls, porch roofs and carports, and the ground line where the plot
slopes. Beside it the floors', eaves' and ridge's levels, the roof's pitch, the overall width between the walls'
outsides and the height over the lowest ground at the building's ends. The ground is the heaviest line, then what
stands against the sky, then what stands out, then the details. Behind a railing of glass the wall, its
doors and its windows are drawn too, in the thinnest, grey lines (#901). `home-studio drawing <house> --facade
north|east|south|west -o f.svg|.png|.pdf|.dxf` draws one (`Garage:north` for a detached building, which has four of
its own); `drawings --facades`, `--sections` or `--elevations facades` adds all of them to a set, a building's four at
one scale. A side is named by the compass when `site.geo` gives north, a turned building's too ("Northwest facade ·
Garage"): the word chooses the side that looks most nearly that way. What is fixed to
the building outside is drawn with it (#907): blinds and shutters outside the windows, as far down as the 3D model shows
them; its outdoor lamps (`lantern`, `wall`, `ceiling` and the like) at the height they are mounted; and a floor's pieces
with `exterior: true` or `shell` (an awning, a sign). The rest is loose, and could cover the doors and windows a permit
drawing is to show: garden furniture, cars, own models and everything else in `site.outdoor`, pieces on a balcony, path
posts, strings of lights and lamps that stand by themselves. It is drawn only when asked for: `--loose` on the command
line, **Furniture and other loose things outside** in the dialogs, `loose: true` on a sheet's facade view. Then what is
within 2 m of the building's walls or on its decks and balconies is drawn as its outline, from the model's own geometry (a
model file that cannot be read is a box, and the title block names it). What is in front hides what is behind, but holes
are seen through, and glass is as a railing's. A pergola against the wall given with `at` and `size` is part of the
building as before. Never drawn: a blind inside a window (the panes are not looked into), neighbours and other buildings,
plants (they would hide the house), what lies flat on the ground, what stands further away or nearer another building, and
what stands on a slope over the ground line. The title block says which of all this the house has and the drawing leaves
out. Loose things beside the house widen the drawing, so the best scale can be a smaller one. A
wall named one by one (`elevation`, or `--elevations WALL:outer`) is still one wall on one floor, without the roof.
Heights in the DXF are y, metres; its layers are `FACADE-OUTLINE`, `FACADE-EDGE`, `FACADE-DETAIL`, `FACADE-THROUGH` (what is behind a glass railing, #901), `FACADE-OUTDOOR`, `FACADE-BLINDS`, `FACADE-LAMPS` (what stands and hangs outside, #907), `GROUND`, `LEVELS`
and `DIMENSIONS`. Code: `src/export/facade.ts`, `facade-model.ts` (what is drawn), `facade-things.ts` and `silhouette.ts` (what is outside), `hidden-lines.ts`.

## Drawing presets and sheets

**Presets** (B5, #228): `home-studio drawing <house> --preset NAME` draws a plan in one of these looks:
`drawing` (the measured plan, default), `furnished` (furniture and room names, no dimensions), `technical`
(dimensions, opening widths, codes and room sizes, no furniture; white rooms, heavier lines), `presentation`
(soft room colours, names and areas, faded furniture, no dimensions) and `electrical` (the #232 plan). `--layers
+dims,-furniture` changes layers on top of the preset for that export only; nothing is written to the house.
`drawings --preset NAME [--layers ...]` gives the set's floor pages a preset. Each layer is a `data-layer` group in
the SVG. The editor's Rendered Plan is a 3D view and has no export preset. File > Export drawing and Export drawing
set have the same presets (#444), with the layers changeable.

**Sheets** (B7, #230): `sheets:` lists composed drawing sheets, each `{number, title?, id?, size: A4|A3|A2|A1
(default A3), orientation: landscape|portrait, views}`. A view is `{view: plan|section|elevation|facade, scale: 1:50|1:100|
1:200|1:500, at?: [x, y], title?}` with `floor` and `preset`/`layers` (plan), `section` (a cut's id), `wall`,
`face`, `floor` (elevation) or `side: north|east|south|west` and, for a detached one, `building` (facade), and `loose: true` for garden furniture and other loose things on it. `at` is the view's top-left corner in mm from the sheet's top-left (default: the next
free place, left to right). Each view is drawn at its scale with its number, title, scale and a scale bar under
it; the title block gives the sheet's number and `Scale 1:n` (or `Scales as shown`). `home-studio sheets <house>
-o set.pdf [--sheet ID] [--svg DIR]` writes one PDF, a page per sheet. A view that does not fit inside the frame
above the title block band at its scale, or overlaps another, is never shrunk: the command lists it and writes
nothing (exit 3); `--force` writes it outlined in red.

**Check on site** (#396): every drawing sheet's title block says "Check measurements on site" beside the date
(in the sheet's language). A note of your own (`--note`, or Note in File >
Export drawing) takes its place; `--no-check` (`drawing`, `drawings`, `section`, `elevation`, `sheets`) or the
dialogs' tick leaves it out (File > Drawing sheets has the same tick under the preview).

**Schedules** (`drawings --schedules`) name each door and window by a code (G-D1, G-W1; G-F1 in Swedish) that the
set's plans then show too (layer `codes`), and materials, types and styles by their names.

**Site plan** (#721): the main house is dimensioned to the plot's edges; each detached building has its name, its outside
width and depth, and dashed lines with the shortest distance to the property line (`site.parcel`, else the plot) and to
the nearest building, measured from the outer walls (not the eaves).

**Letters** (#720): a PDF has the letters of the house's names as written. Western European ones use the PDF's own
Helvetica; for others (ł, Cyrillic, Greek) the used letters of Liberation Sans are embedded, some kB. A sign that
font lacks too (Chinese, emoji) is replaced, and the command or dialog says which.

**Language** (#718): the words on a sheet (scale, paper, sections, headroom, legends, the check line) are English or
Swedish: the language chosen for it (`--lang en|sv`, or Language on the drawing in the editor's dialogs), else the
house's `language`, else the editor's language; the command line falls back to English. Names in the house file stay
as written.

The editor lays sheets out under File > Drawing sheets (#444). Edit ops: `sheet.add`, `sheet.set`, `sheet.delete`,
`sheet.view.add`, `sheet.view.set`, `sheet.view.delete` (a view is named by its `index` in the sheet's list).

```yaml
sheets:
  - number: A-101
    title: Plans
    size: A2
    views:
      - {view: plan, floor: ground, preset: presentation, scale: "1:50", at: [20, 20]}
      - {view: section, section: a, scale: "1:100", at: [300, 20]}
```

## Collections

`collections:` holds saved filters (O7, #322): `{id, name?, filter, text?, members?, authorized?}`.
`filter` is the O6 filter of `find` (docs/mcp.md, "Find things by description"); `home-studio collection <house> save
<id> "outdoor lights"` reads the phrase once, stores the filter and the phrase as `text`, and snapshots the matches as
`members`, the ids the owner confirmed. Membership is always computed from the filter against the house; `members` is
only what was confirmed. `collection <house> preview <id> [--snapshot ha.json]` shows the matches now against `members`:
elements added and removed, with why. `confirm <id>` makes the current matches the members.

`authorized: true` marks a collection an action may target (scenes, automations). Such a collection never grows by
itself: its effective target is `members` ∩ current matches. A new matching lamp is listed as "pending, confirm to
include" and is not targeted until `confirm`; an element that was removed or stopped matching drops out at once. An
authorized collection with no `members` targets nothing. A collection without `authorized` is a live query.

A fixed list, such as a selection saved in the editor, is `filter: {ids: [...]}`: exactly those element ids, decorations
included.

Decorations: a light filter leaves decorative lights out unless it says `decorative: true` (`false` for none at all).
A lamp is decorative when its `kind` is `string` (festoon lights) or it has `decoration: true` (`decoration: false`
makes it an ordinary light). A lamp is outdoors (`place: outside`) when its `kind` is `lantern`, `bollard`, `string` or
`spot`, or it has `outdoor: true` (`false` overrides). So "outdoor lights" is the porch lantern and path posts, not the
string lights.

## Parts of the house (`house_parts`, #843)

A part is a named set of things to show, hide or plan together, e.g. an extension you are trying out:

```yaml
house_parts:
  - id: extension
    name: Extension
    members: [w-3k9x2a, w-0b7rqe, r-8d0q1c, desk, ground/annex, ground.stairs[1]]
    built: false            # planned: not built yet (default true)
```

`members` names each thing as the file already does: an item's uid (furniture, devices, lamps, garden things), the
durable id of a wall, opening or room (see Walls, `id:`), a room's `<floor>/<key>`, the `id` of a stair, void, block,
balcony or ramp, else its place (`ground.stairs[1]`, `roof.roofs[0]`, see Where things are). A thing may be in several
parts. Nothing joins a part by itself: a lamp added later in a room of the part is not in it until it is added.

`built: false` marks a planned part. The editor shows it (marked *planned* in Contents) and hides or shows it like any
other, but everything made of the house for others leaves it out: the build for the viewer and Home Assistant's twin
(`build()` in `src/build.ts` uses `builtOnly` from `src/core/house-parts.ts`), publish and its extra files, Live with
Home Assistant, the 3D model exports, pictures, and the 2D drawings (plans, DXF, drawing sets, sheets, facades, elevations,
sections and the measurement list, in the editor and from the command line). A planned wall goes with its doors, windows and sockets. Hiding
things in the editor's view is never in the file and never sent; only `built: false` leaves something out.

Drawings of a planned change, such as for a building permit, can include the planned parts when asked: *Include
planned parts* in the editor's export dialogs (Export drawing, Export drawing set, the sheet layout, Export for other
programs: DXF, GLB and IFC), shown only when the house has a planned part and off each time; `--planned` on the
command line's `drawing` (also `--format dxf` and `--list`), `drawings`, `sheets`, `section` and `elevation`; and
`planned: true` in the export functions' options (`forOthers` in `src/core/house-parts.ts`). The twin, publish, the
Home Assistant files, Live with Home Assistant, the send after Save and `home-studio build` (it writes the twin) always
leave planned parts out.

A member that names nothing any more (the thing was deleted, or renamed so its derived uid changed) is reported by the
design rule `part-member` (`home-studio rules`, the editor's house check); take it out with `part.set`.

### What a part replaces (`replaces`, #935)

A planned change also takes things away: a window becomes a doorway, a wall goes, a shed is pulled down. `replaces` names
them as `members` does, and today's house and the planned one come from one file:

```yaml
house_parts:
  - id: garden-room
    name: Garden room
    built: false
    members: [w-new1, w-new2, r-garden, o-doorway]
    replaces: [o-old-window, w-inner, old-shed]
```

| | members | what it replaces |
|---|---|---|
| planned (`built: false`), today's house: the twin, publish, Live, pictures, drawings without `--planned` | out | in |
| the planned house: `--planned`, *Include planned parts*, the editor while the part is shown | in | out |
| built | in | out |

Nothing is deleted from the file by this. When the part is built, delete the old things and empty the list: *Delete what it
replaced…* in the part's menu in Contents, or `group.delete` and `part.set` with `replaces: []`.

- The new opening lies where the old one is, in the same wall. Overlap checks and edit ops let that pair be, and still tell
  of two openings that are in the house at the same time. A new one is drawn over the old and then put in the part; until
  then the rule `opening-overlap` tells of it.
- Every check (`rules`, `check`, `health`, `tour`, the editor's house check) judges one state at a time, today's house and the
  planned one, and says once what is wrong in both.
- Figures (`schedule`, `quantities`, `heatloss`, `lighting`, `coverage`, `audio`, `runoff`, `foundation`, `seasons`, `sun`,
  `feasible`) are of the planned house. `inspect` and `query contents` or `near` list what the file holds, both states. The handbook and the sun table for Home Assistant are of today's.
- When a wall goes and two rooms become one, make the new room under a key of its own (`open-kitchen`), as a member, and let
  the part replace the two old rooms. Things that stand in them stay unless they are named too.
- A thing two parts replace is out as soon as one of them is in the house. A thing that is a member of one part and replaced by
  another is in only while the first is in and the second is not. Two planned parts that put different doorways in the same
  place are both in the planned house and are told of: use design alternatives for that choice.
- A thing in both lists of one part counts as a member; the ops refuse to make that, and the rule `part-member` tells of it,
  and of a name in `replaces` that points at nothing.

Edit ops (`home-studio edit`, the editor's command layer):

| Op | Fields | |
|---|---|---|
| `part.add` | `name`, `members`, `replaces`, `built`, `id` | Makes a part. A wall, opening or room given by its place gets a durable id, so the part keeps it when its list moves. `id` defaults to the name, slugged. |
| `part.set` | `id`, `name`, `built`, `members`, `add`, `remove`, `replaces`, `add_replaces`, `remove_replaces` | Renames it, marks it built or planned, sets its members or adds and takes out some, and the same for what it replaces. |
| `part.remove` | `id` | Removes the part; its things stay. `part.delete` is the same. |

```json
[{"op": "part.add", "name": "Extension", "members": ["ground.walls[4]", "ground.rooms[2]", "desk"], "built": false},
 {"op": "part.set", "id": "extension", "built": true}]
```

## Constraints

`constraints:` holds relationships that hold while geometry moves (A2, #213). Each edit (`home-studio edit`, the MCP
edit tool) fixes up what they drive after every op, in the same batch, so the change and its fix-up are one undo step.

```yaml
constraints:
  - {id: c1, kind: centre, opening: o-3k9x2a, on: wall}                     # stays centred on its wall
  - {id: c2, kind: centre, opening: hall-window, on: room-side, room: hall, side: n}
  - {id: c3, kind: gap, a: desk, b: shelf, axis: x, distance: 0.3}          # clear gap between footprints
  - {id: c4, kind: offset, terrace: site:terrace:terrace, floor: ground, dz: -0.15}
  - {id: c5, kind: parallel, a: w-1x8k2a, b: w-9fz31q, distance: 1.2}      # corridor width, face to face
  - {id: c6, kind: stair, stair: s-1, wall: w-1x8k2a, distance: 0}         # the stair stays by the wall
  - {id: c7, kind: stair, stair: s-2, other: s-1, by: [0, 0]}              # over the stair below
  - {id: c8, kind: area, room: r-4kd02m, area: 14}                         # a wanted area, never enforced
```

| Kind | Keys | Kept |
|---|---|---|
| `centre` | `opening` (its id; `constraint.add` gives it one), `on: wall`, or `on: room-side` with `room` and `side` (`n`, `e`, `s`, `w`) | the opening's middle at the middle of its wall's centre line, or of the room's side where it runs along the wall. A change to the wall, the room or the opening's width re-centres it. |
| `gap` | `a`, `b` (item uids; an item without `id` is given its uid), `axis` (`x`, `y`), `distance` (m) | the clear gap between their footprints along `axis`. The one that moved drags the other (by its move, then along `axis` to the gap), on along a chain. |
| `offset` | `terrace` (a terrace's or deck's uid), `floor`, `dz` (m) | the terrace's top at the floor's `z` + `dz`: a new floor level moves the terrace's `z`. |
| `parallel` | `a`, `b` (wall ids; a wall without one is given one), `distance` (m) | the clear distance between the faces of two straight parallel walls on one floor. The one that moved (or got thicker) keeps its place and the other moves as `wall.move` moves it: joined walls, openings and rooms follow. With neither moved, `b` moves. Angled walls work; curved ones are refused. |
| `stair` with `wall` | `stair` (its `id`, written when needed), `wall` (running east-west or north-south, on the stair's floor), `distance` (m, from the wall's face) | the stair moves with the wall. Moving the stair away from the wall is refused; along the wall it moves freely. One wall per stair and direction. |
| `stair` with `other` | `stair`, `other` (a stair on another floor), `by` (`[dx, dy]`, the south-west corner of `stair` minus that of `other`) | the two keep their offset: whichever moves takes the other along. |
| `area` | `room` (its id or key), `area` (m², inside the walls) | nothing: `constraints` reports how far the room is from it. `room.reach-area {room, wall, area?}` moves one chosen wall until the room has it. |

Editing a driven value directly (sliding a centred window, raising a held terrace) is refused; release the constraint
first. Two constraints that cannot both hold (one opening centred twice, one terrace held twice, two gaps between one
pair on one axis, two walls on one side of a stair), and a loop of gaps, or of walls and stairs, are refused when added and listed by `home-studio constraints <house>`;
in a file, a constraint with such a problem is left out until fixed. An edit that deletes something a constraint names
is refused (the editor removes the rule and says so). So is one that a confirmed measurement or a locked object stands
in the way of. Ops: `constraint.add {kind, ...}` (applied at once), `constraint.set {id, distance}` (gap, parallel,
stair with wall: the follower moves), `constraint.remove {id}` (the geometry stays). `wall.move` ops in a row on a house
with tied walls count as one move: moving both by the same amount moves each once; different amounts are refused.

**Free editing (#914).** The editor and `home-studio edit` make an edit that leaves a constraint unmet (it cannot hold,
conflicts, or what it names is gone) instead of refusing it: the constraint stays in the file and the design rule
`constraint` (`home-studio rules`, Check the house) names it. `edit --strict`, and the editor's setting "Refuse edits that
break a rule", refuse it as described above. Editing a driven value directly is refused either way.

## Coordinates

Metres. x runs east, y north, z up. Put the origin at the house's south-west corner. Heights inside a floor are measured from that floor's level. Walls usually run east–west or north–south; see Walls for walls at an angle.

## Top level

| Key | |
|---|---|
| `format` | `1`. Optional: a file without it is format 1. |
| `house` | the house's name |
| `language` | `en` (default) or `sv`: the language of the names the builder gives windows, floors and door leaves ("Window Kitchen north", "Fönster Kök norr"), and of the element ids the viewer's register is keyed by (`window:ground:kitchen:e1`, `window:ground:kok:o1`). Drawing sheets are written in it too. Pick it once: changing it later changes the ids. |
| `defaults` | `furniture` (`library` or `simple`, see Furniture), `wall` (inner wall thickness, 0.12), `outer_wall` (0.3), `sill` (0.9), `head` (2.1, top of windows and doors), `door_height` (2.05), `door_width` (0.9), `window_width` (1.2), `height` (ceiling height, 2.5), `cut` (1.25: plan views cut the walls at this height, like a plan drawing) |
| `models` | your own furniture, described as parts (see Models) |
| `site` | the garden, see below |
| `floors` | the floors, from the bottom up, and last the roof level (the roofs, see Roofs) |
| `materials` | your own materials: `{id: {color: "#rrggbb", rough, alpha, metal, name, like, pattern, scale, cover, paint}}` (see Materials) |
| `prices` | optional unit prices for `home-studio quantities`: see Prices |
| `collections` | saved dynamic collections, see Collections |
| `house_parts` | named parts of the house (an extension), built or planned: see Parts of the house |
| `grid` | *(viewer)* the main fuse box, for the power-flow overlay: `{sensor, at: [x, y, z], floor, street, entry}`. Passed through untyped; the electrical plan draws the box at `at`. Its circuits are `circuits` (see Electrical) |
| `energy` | which Home Assistant sensors are the home's energy (#959), for a home without the Energy dashboard or to say it otherwise: `grid: {power, export, price, inverted}`, `solar: [{entity, roof, name}]`, `battery: [{power, soc, device, name, inverted}]`. Powers are sensors in W or kW, never kWh. `grid.power` is plus in and minus out (`export`: a sensor of its own for what goes out, taken off), a battery's `power` plus while charging, panels' `entity` plus; `inverted: true` turns one that counts the other way. `price` is the price sensor, `soc` the charge in percent, `roof` the group of panels (`Main.solar[0]`), `device` the drawn battery's id. A part given here is as it says; what is left out comes from Home Assistant's Energy settings, else from the panels' own `entity` and `grid.sensor`. Command: `energy.set`. See [Home Assistant's energy](ha-connection.md#the-homes-energy). |
| `circuits` | the fuse box's circuits: `{id, name, fuse, rcd, phase, points, lamps, switches}` (see Electrical) |
| `car` | *(viewer)* extra data for a car device: `{name, charger_mode, presence, windows, doors, label: [x, y, z], cable: [[x, y, z], ...], floor}` |
| `ha_entities` | opt-in model-derived Home Assistant sensors, default none: `{room: [area, volume, ceiling_height, open_windows], floor: [area, open_windows], house: [floor_area, open_windows, model_freshness]}` (any subset); `except_rooms: [<floor>/<room key>, <room key>, <room name>]` gives those rooms no room sensors (they still count in the floor and house totals); `sun: [windows, terraces, <opening ref>, <terrace id or name>]` gives those elements a sun sensor (K10). Volume under a sloping ceiling is the volume under the slope. Home Assistant makes the sensors from the published version (docs/ha-connection.md). They are outputs of the house, so the editor never offers one as a link. See agent-guide, K8 and K10. |
| `heat` | the heat-loss estimate's settings (`home-studio heatloss`, #591): design temperatures, air changes, U-values and λ. See Heat loss. |
| `inspect` | the inspection tour (`home-studio tour`, H10): `{ignore: [...]}` leaves findings out by ref, place, finding key or detector (`floating`, `clipping`, `stairs`, `terrain`, `surfaces`, `doors`, `windows`, `walkway`, `placement`). `check` and `health` (the MCP tool too) leave the same findings out of their warnings and say how many (`N set aside in inspect.ignore`, `setAside` in `--json`); errors are never left out. `{rules: {walkway: {level: error, limit: 0.7}}}` changes the design rules (#827) by their id: `level` is `error`, `warning` or `off`, `limit` the number the rule goes by, metres or a share from 0 to 1 (`home-studio rules <house> --list` shows them all). What is not named is as usual; an unknown rule or a number out of range is left as usual, with a warning. Command: `rule.set`. |
| `ha_sensors` | user-defined spatial aggregate sensors (O5), default none: list of `{id, name, kind, select, filter, when, minutes, any, unit, device_class, publish}`. `kind`: `count`, `average`, `min`, `max`, `sum`, `over_time`. `select`: `{floor, room, outside, element, domain, role}` (`element`: window, door, lamp, device, furniture, motion, leak, power, outdoor, any; `room` is `<floor>/<key>` or a bare key; `outside` = site things). `filter: occupied` keeps rooms whose bound motion/presence entity is on. `count`/`over_time` test `when` (default on/open/opening); `over_time` needs `minutes` and `any: true` gives on/off. Unbound or unavailable inputs are listed; no usable input gives unavailable, never 0. `publish: true` ships it in `derived-entities.json` (`attributes.spatial.inputs`). `home-studio sensors <house> list\|preview [--snapshot f]`. |
| `sections` | section cuts (A8): see Sections |
| `twin` | *(viewer)* other data for the viewer, passed through as it is. `twin: {alarm: alarm_control_panel.x}` names the house's alarm for the Security layer, and `twin: {water: {valve: valve.x, flow: sensor.x}}` the main water valve and the flow meter for the Water layer when they stand nowhere in the house |

## Site

```yaml
site:
  grade: -0.3                  # the garden's level relative to the ground floor
  plot: [x0, y0, x1, y1]       # the ground plate (default: 10 m round the house; with nothing built yet, round the picture to trace or the origin)
  ground: grass                # the ground plate's material, or false for none
  geo: {lat: 59.32507, lon: 18.07078, north_deg: 12}   # where it is on the earth (see Place on the map)
  context: house.context.geojson   # neighbouring buildings, for context only
  climate: {zone: 3, zone_source: zonkartan.se 2026-12, soil: clay}   # the garden's growing conditions (see Growing conditions)
  outdoor: [...]               # trees, paving, hedges ... (see Furniture; `at` in house coordinates)
  features: [...]              # paths, roads, fences, lawns, ponds ... drawn as lines and areas (see Garden features)
```

Optional, for the viewer: `center` (`[x, y]`, the middle of the house it turns round), `outdoor_center` (`[x, y]`, the same for the garden view) and `lift` (how high it looks at, metres). `rain` (`{axis, ridge, half, eave, slope, low}`, a gable) says by hand where rain stops; without it, it is worked out from the main roof. It is needed when the roof is a model of its own.

### Growing conditions

`site.climate: {zone, zone_source, soil, exposure}` (#1015, all optional) says what the garden's plants have to live with:

| Key | Meaning |
|---|---|
| `zone` | The Swedish growing zone of Riksförbundet Svensk Trädgård, a whole number from 1 (mildest) to 8. **You set it**: read it on their zone map, <https://zonkartan.se/>. The map is under copyright, so home-studio has no zone borders, fetches none and never works the zone out from `geo`. |
| `zone_source` | Where the zone is from, in your own words (`zonkartan.se 2026-12`), at most 200 characters. |
| `soil` | The soil as it usually is on the plot: `sand`, `loam`, `clay`, `peat` or `unknown`. |
| `exposure` | The wind: `sheltered`, `normal` or `windy`. |

A `bed` (Garden features) that is not as the plot says so with its own `soil` (the same words) and `moisture` (`dry`, `normal`, `moist` or `wet`; `normal` when left out). In the editor: **House settings ▸ Place on map ▸ Growing conditions**, and the bed's Properties. As commands: `{"op":"site.set","climate":{"zone":3,"soil":"clay"}}` (keys given merge into what is there, null removes one) and `{"op":"feature.set","feature":"Border","soil":"sand","moisture":"dry"}`. `inspect` shows both. A copy of the project made for someone else keeps them: a zone covers a large part of the country, but do not write an address in `zone_source`.

### Place on the map

`site.geo: {lat, lon, north_deg, anchor}` says where the house is on the earth: `lat`/`lon` (WGS84 degrees) is where the model point `anchor` (`[x, y]`, default `[0, 0]`) stands, and `north_deg` is the compass bearing of the model's +y axis, degrees clockwise from true north (default 0: +y is north; a house drawn square to a street that runs 20° east of north has `north_deg: 20`). The sun (simulated sun, `home-studio sun`, the viewer's shadows, wind and compass) and the viewer's map use it. The older `site.latitude`/`site.longitude` still load, as a `geo` with north 0 at the origin; `geo set` replaces them. In the editor it is **House settings ▸ Place on map**; as a command, `{"op":"site.set","geo":{"lat":59.32507,"lon":18.07078,"north_deg":12}}` (keys given merge into what is there, one undo step; `"geo":null` removes the position; `latitude`/`longitude` still work and update `geo` when there is one). **Look at the real place** (same panel) opens the spot in Google Maps, Street View (standing on the nearest `road`/`street` feature, facing the house), Mapillary and OpenStreetMap in a new tab, from `site.geo` (`src/core/place-links.ts`); nothing is fetched, and Google's imagery may be looked at, not traced or copied into the house. Conversions are on a local tangent plane at the anchor (`src/core/geo.ts`), good to centimetres across a plot and its neighbourhood.

`site.datum` (#765) is the height above the sea, in metres, of the house's zero (z = 0), for example `datum: 24.6`. It places ground heights from a file and changes nothing else in the model. It is written by an import that was given a height, or with `{"op":"site.set","datum":24.6}` (`null` removes it). When the survey points (`site.registration`) give the height, by their `datum` or their own heights, **theirs wins**: it is what places a file, `site.datum` is warned about when it differs by more than 5 mm, and an import does not write it. A house without it is as before. It goes, like the survey points, when a project is shared without its location. No export (IFC, DXF, glTF) writes a height above the sea.

**Place on the map…** (#742, the first button of House settings ▸ Place on map) shows the outline of the ground floor's outer walls over a map at true size, with the plot's other buildings, the entrance and the plot's edge. Click your building there and the house is fitted on it, by position and direction only (never resized or mirrored; a right-angled house and building are laid square to each other). Maps draw roofs, simplified, so the outline with the eaves and terrace or porch roofs, without small bays, or the rectangle round one of these is tried too, and what matched is said; **Turn to the next direction** steps through the others, and it says how far apart the outlines are, or that the building is another shape. It can also be dragged, turned by its handle or the North field, and nudged with the arrow keys. Nothing is written until **Use this position** (one `site.set` `geo`, one undo step, the anchor kept). The buildings are those of `site.context` and, after a yes, OpenStreetMap's outlines within 150 m (Overpass); the background is the street map, an aerial photo or Lantmäteriet's orthophoto, or outlines only. A house without a position is found by a pasted coordinate pair, Home Assistant's location or an address search (one request to OpenStreetMap's Nominatim when Search is pressed). When the new place is outside what `site.context` covers, it offers to fetch the neighbours again. Exact coordinates identify a home, so `pack` leaves out `site.geo`, `site.latitude`/`longitude` and `site.context` (with its file) unless `--location`, and `build --share` builds without them (the Home Assistant publish and the plain `build` keep them: the sun needs them).

**Line up with the map…** (#763, under it, in Show ▸ Around it, by the map's credit while the map shows, and in Search) does the fine adjustment in the drawing itself, in 3D or on the site plan: the map slides and turns under the plot until the roads meet. It writes the same thing, one `site.set` `geo` with `lat`, `lon` and, when turned, `north_deg`, as one undo step; `anchor` and everything on the plot stay as they are. When the plot has a drawn road (a `site.features` road) and OpenStreetMap has a street near it, **Fit to the road** is offered. A plot with `site.registration` is asked about first, as its survey points are more exact than a map.

`site.within` is the apartment house a home is in (#917): a plain building round it, so that the home is seen on the right floor and in the right place.

```yaml
site:
  within:
    name: Lakeside court                                # optional
    outline: [[-14, -6], [22, -6], [22, 8], [-14, 8]]   # model metres, may be concave
    floors: 6              # storeys above the ground
    on_floor: 3            # the storey of the home's lowest floor; 0 is the ground floor
    floor_height: 2.9      # floor to floor (2.9)
    ground_height: 3.4     # the ground floor's, when it differs
    plinth: 0.4            # the ground floor's level above the ground (0)
    roof: {type: gable, height: 3, overhang: 0.4}       # flat (default), gable or hip
    windows: {spacing: 3, width: 1.4, height: 1.4, sill: 0.8, sides: {2: false}}   # or false; a side runs from corner n to n+1
    color: '#f4f3ef'
    guessed: [floors, floor_height]                     # which of these are guesses
```

`outline`, `floors` and `on_floor` are needed. The home keeps its own numbers: the ground lies `plinth` plus the storeys below under its lowest floor, which gives `site.grade` (a file with both is refused). On the home's storeys the building gives way to the home's walls, balconies and decks of that floor; a deck at such a floor is a slab, not a block down to the ground. `on_floor` above 0 counts as `below: closed`, and storeys above the home as `above: closed`. The building is context: seen in 3D (Side by side's too), in the plan (faint under a floor, a light area with a firm edge on the whole plot), in the published view and by the sun studies and sun sensors. It is in no area, quantity, facade or section drawing, exported plan or sheet, `photo` picture, GLB, IFC or DXF. A neighbour of `site.context` on the same place is left out. Sharing without the place leaves `site.within` out too, unless nothing in the file says where the house is. Set it with `site <house.yaml> within` or `site.set {within: {...}}`, which merges key by key (null goes back to the usual value).

`site.context: file.geojson` (relative to the house file) holds neighbouring building footprints (GeoJSON Polygons and MultiPolygons; `height` gives the height, else `building:levels` x 2.8 m plus 1 m, else 6 m). The build turns them into model metres for the viewer, which draws them as plain massing (a gable roof along the longer side of a roughly rectangular outline, else a flat top) that is whole near the plot and fades out with distance from its edge (`site.parcel`'s outline when there is one, else the plot; gone at 150 m by default). Live's Surroundings and the Home Assistant card's Layers menu switch them on and off (#691). They are context only, never part of the model: footprints whose middle lies on the plot (the house itself) are left out, and nothing is fetched while loading. Set it with House settings ▸ Place on map ▸ Fetch neighbouring houses (#794), `geo fetch-context --write`, or `{"op":"site.set","context":"context.geojson"}` for a file already there (null removes it).

```
home-studio geo house.yaml show                                     # the placement, the plot's corners as lat/lon, a map link
home-studio geo house.yaml set --lat 59.32507 --lon 18.07078 --north 12 [--anchor x,y] --write
home-studio geo house.yaml from-registration [--crs EPSG:3006|utm33n ...] --write   # from site.registration's survey E/N
home-studio geo house.yaml fit --building 123456789                 # lay the house on that building (OSM way number, or lat,lon)
home-studio geo house.yaml fetch-context --radius 150 --write       # OpenStreetMap buildings through Overpass
home-studio geo house.yaml fetch-context --source lantmateriet --write   # Lantmäteriet's buildings (Sweden, an account)
home-studio geo house.yaml fetch-boundary --write                    # the property line from Lantmäteriet's map
home-studio geo house.yaml fetch-heights --radius 100 --write        # ground heights: Lantmäteriet's 1 m model (an account)
home-studio geo house.yaml fetch-heights --source copernicus --write # or Copernicus GLO-30 (open, 30 m, a surface model)
```

Every command is a dry run without `--write`. `from-registration` converts the registration's projected coordinates (in the system its `crs` names, else `--crs`, else SWEREF 99 TM) to WGS84 and measures the true bearing of +y (the grid rotation plus the meridian convergence). `fit` (#742) lays the ground floor's outer outline on a building by a least-squares fit of the two outlines and lists the directions, best first, with how far apart they are (`rms`, `max`, metres), a `verdict` (`good`, `similar`, `other`), how many directions are `tied` and how many nearby buildings have the same shape; `--write` takes the first, or `--direction N`. The plot's other buildings, where they match outlines, settle equal directions. It reads the outlines from the `site.context` file and asks Overpass only for a building that is not there, which sends the way number or the given point. `fit` (then), `fetch-context`, `fetch-boundary` and `fetch-heights` are the only commands that go on the network, and only when run. `fetch-context` sends the house's position and the radius to the Overpass API (`--endpoint` for another server), writes `<house>.context.geojson` next to the house (map data © OpenStreetMap contributors, ODbL) and, with `--write`, points `site.context` at it. With `--source lantmateriet` it asks Lantmäteriet's Byggnad Direkt instead, with the owner's account (radius at most 500 m; the file says © Lantmäteriet and CC BY 4.0; the house's own buildings are left out of it). `fetch-boundary` asks Lantmäteriet's Fastighetsindelning Direkt for the property area under the `site.geo` anchor and writes it as `site.parcel`, the way `import-parcel` does (through `site.registration` when its survey points name their system, else through `site.geo`; setbacks and hand-moved corners stay; refused for the house with building designs shown on it). Lantmäteriet's lines are not legally binding. `fetch-heights` sends the box round the plot (`--radius` metres from its middle, at most 1000, in longitude and latitude) to Lantmäteriet's STAC API for Markhöjdmodell grid 1 (the bare ground at 1 m, RH 2000; the same account) or, with `--source copernicus`, to Copernicus GLO-30 on AWS (open; 30 m and a surface model: trees and roofs count, so only the broad slope), reads only the needed parts of the tiles, writes the heights cut to the box as `<house>.heights.tif` (also in a dry run; `--out` for another name) in the survey points' system, else SWEREF 99 TM, and with `--write` brings them into `site.terrain` as `terrain import` does (`--replace` for an earlier file's heights, `--datum H` for the garden's height above the sea or `--zero H` for the house's zero; without them, survey heights or `site.datum` the ground at the house is put at the garden's level). The output's `operation` is the same step as a command of an edit batch (`terrain.import`). Accounts, endpoints and what is verified: [map-sources.md](map-sources.md).

**Trees from open data** (#726). `home-studio site trees <house.yaml> --chm file.tif [--osm file.geojson] [--min-height 3] [--conifers pine|spruce] [--replace-guessed] [--all] [--crs EPSG:3006] [--units dm|m] [--write] [--json]` puts the garden's trees where they stand, with their heights and crowns, from a canopy height model (a GeoTIFF of heights above the ground, such as Skogsstyrelsen's "Trädhöjd laserdata": 1 m cells, decimetres, SWEREF 99 TM, downloaded by hand) and an OpenStreetMap GeoJSON export. The house must have `site.geo`. Whole-number samples are read as decimetres and floating-point ones as metres (`--units` to say otherwise); the file's nodata value is skipped; the file's coordinate system must be one of those under Registration (`--crs` when it names none, default SWEREF 99 TM). A tree top is the highest point in a circle that grows with its height, at `--min-height` or more (default 3 m); tops in a taller tree's crown or within 1.5 m of one are that tree. Its crown is the connected region round the top at half its height or more (claimed tallest first, never climbing into a neighbour's), and `r` the radius of a circle of the same area, at most 10 m. A crown narrow for its height (r under 0.22 of it) makes a `conifer` (a spruce; a `pine` with `--conifers pine`, since heights alone cannot tell them apart), under 0.32 a `birch`, else a round tree; `h` is the measured height and `trunk` the part under the crown (a fifth to three fifths of the height). OSM `natural=tree` points become trees (`height`, `diameter_crown`, `leaf_type`, `genus`/`species`/`taxon`, also `species:en` and `species:sv`: Betula is a birch, Pinus, "pine" or "tall" a pine, Picea a spruce; else 8 m high), left out next to a CHM tree (one named a pine makes that tree a pine); `natural=wood` areas are counted, not filled. Found trees on the house or another building, paving, decks, terraces, roads, paths, driveways, hedges, ponds and pools are left out, and outside the plot (the parcel's outline when there is one) unless `--all`. New trees carry `source: chm` or `source: osm`, and a later run with that source replaces them (a run that finds the same trees changes nothing). Trees with `guessed: all` are kept unless `--replace-guessed`; trees placed by hand are always kept, and a found tree within 2 m of a kept one is left out. A dry run without `--write` prints what would be added, replaced, kept and left out, and why. Nothing is fetched. Code: `src/geom/chm-trees.ts`, `src/cli/site.ts`.

The map under the house in the viewer is a viewer setting, not part of the house file: `map: {tiles: "https://tile.openstreetmap.org/{z}/{x}/{y}.png"}` (see docs/viewer-contract.md, 1.8). In the editor, Live ▸ Surroundings chooses a street map, an aerial photo or Lantmäteriet's orthophoto ([map-sources.md](map-sources.md)). It is off by default. Privacy: once it is on, the tile server learns which area is being looked at (from the tile coordinates) and the viewer's IP address.

### Parcel and setbacks

`site.parcel: {outline: [[x, y], ...], setbacks: 4 | {default: 4, edges: {0: 6}, count_eaves: true}}`: the property outline (edge i runs from point i to i+1) and the distance buildings keep from it. Each building (the house, a detached `building:`) is checked by the real outline of its outer walls, an L stays an L. `count_eaves: true` adds the roofs' overhang (and verge) to the building; default false (walls only). Check with `query <house> setbacks`. A line without `setbacks` has none: no distance is assumed, the local rules decide.

Like walls, the parcel takes `confirmed:`/`guessed:` marks: `position` (every corner), `length` (of every side), `setback` (the distances and `count_eaves`), named `parcel` in `confirm` and `unlock`.

Privacy: the outline says where someone lives. A shared view (Share a view) leaves it out, as does publishing to Home Assistant. The house file, a project archive (one for someone else loses `geo`, `registration` and `context`, so no coordinates are left; the outline itself, in the house's own metres, stays), site drawings, drawing sets and DXF with the parcel layer include it.

The `parcel` drawing layer draws the outline (dash-dot), the setback guide (thin dashed, distance on each edge) and a building corner inside a setback in red with its shortfall. On for site pages, off for floor plans; `drawing --layers +parcel` or `-parcel`.

### Limits on what may be built

`site.limits` holds the owner's own rules for a group of detached buildings. Nothing is built in: every number is
written by the owner. The numbers here are made up.

```yaml
site:
  limits:
    - name: Outbuildings
      buildings: [Cottage 1, Cottage 2]
      options:                              # met when any one option is
        - {count: 2, footprint_each: 20}    # up to two buildings of at most 20 m² each,
        - {count: 1, footprint_each: 35}    # or one of at most 35 m²
      height_max: 4                         # metres from the ground to the top of the roof
      height_from: 12.3                     # optional: a ground level that replaces the average
      distance_min: 4.5                     # metres to every other building
```

`name` (unique) and `buildings` are required, with at least one of `options`, `height_max` and `distance_min`.

- **Footprint:** the outline setbacks use: the outer walls of the building's ground floor together with every floor
  over it (a part that sticks out on one floor only counts), with the eaves when
  `site.parcel.setbacks.count_eaves` is on. A building at an angle (`buildings:` with `rot`) is measured where it
  stands. Where outer walls are at an angle to each other or curved, the area and distances are only bounds: a
  rule they still satisfy is met, otherwise it cannot be checked.
- **Height:** the top of the roof covering at its highest, over the average ground under the footprint (the grade
  without terrain), or over `height_from`. Chimneys and dormers are not counted. A building without a roof has no
  known height.
- **Distance:** footprint to footprint, to the main house and to every other building, listed or not.
- A named building that is not in the house does not count, and is warned about (it may not be built yet).

`check` and `health` warn for each rule not met, or not checkable; limits are not part of `inspect.ignore`. The design rule `building-limits` set to `off` silences them.
Renaming a building (`building.set`) renames it here; deleting one leaves the name; a copy is not added.
Commands: `limit.set` (by name; `null` removes a key, `to` renames) and `limit.delete`.
The **ground floor** is the lowest floor that is not a basement where the building stands: a floor is a basement when
the ground round it (the average under its outline, `site.grade` and the terrain) is above the middle of its height.
The level 0 says nothing by itself: a ground floor on low ground lies far below it. A basement is not part of the
footprint, nor are balconies, canopies and decks. A building's size (in lists and designs) is its ground floor's outline,
and "Go inside" opens that floor.

### Survey points

`site.registration: {units: m|mm|cm|ft, crs?: EPSG:3011, rigid?: true, datum: 0, controls: [{name?, local: [x, y], survey: [E, N], local_z?, survey_z?}, ...]}`: at least two spots known both on the plan (`local`, metres) and in a survey such as SWEREF 99 (`survey`, east first, in `units`). Written by `home-studio register --write` or by **Survey points…** in the editor; each reads the other's. `datum` is the height above the sea of the house's zero (`local_z` is `survey_z - datum`), which places ground heights from a file (0 and no heights: not known, and `site.datum` says it). Only the points are stored, the fit is made again on every load. `rigid` keeps the survey's lengths (what the editor writes for new points); without it the fit may also change the size of what is brought in, which the editor says. The house itself is never scaled. The points say where the house is: they go when a project is shared without its location.

`crs` (#674) is the coordinate system of the `survey` coordinates, as an EPSG number: `EPSG:3006` is SWEREF 99 TM and `EPSG:3007` to `EPSG:3018` its local zones (12 00, 13 30, 15 00, 16 30, 18 00, 14 15, 15 45, 17 15, 18 45, 20 15, 21 45, 23 15 in that order); the ETRS89 (`EPSG:258xx`) and WGS 84 (`EPSG:326xx`, `EPSG:327xx`) UTM zones are known too. It is chosen in **Survey points…** or given with `register --crs`. With it:
- a property line or a height file in another known system (latitude and longitude too, but not for a grid) is converted, point by point. A GeoTIFF and GeoJSON name their system; for other files it is chosen in the dialog or given with `--crs`;
- a `rigid` fit keeps the lengths on the ground. SWEREF 99 TM shortens them by up to 0.04 % (4 cm in 100 m), and without `crs` that stays in what is brought in.

Without `crs` nothing is converted and nothing is guessed: the file and the points must be in the same system. A number that is not among these is kept and treated the same way. The numbers are longitudes and latitudes or eastings and northings, east first. SWEREF 99, ETRS89 and WGS 84 are taken as one, which can be up to a metre off for positions measured in WGS 84 itself. Heights are never converted: they must be in the height system of the house's zero (in Sweden often RH 2000).

### Balconies

`balconies:` on a floor: `{rect: [x0, y0, x1, y1], against: w, railing: true, thickness: 0.18, material: concrete}`: a slab level with the floor (top 2 cm under it) outside an outer wall, `against` the side of the rect on the house's wall, with a 1 m glass railing on the other three sides (`railing: false`: none). `railing` can also be an object, `{style, height, material}`, like a deck's railing (`style`: `picket`, `board`, `panel`, `mesh`, `glass` or `bars`, metal bars on two rails; `bars` and `mesh` default to steel); `true` stays the glass default, so old files look the same; `{component: <railing component>, ...overrides}` takes a shared railing (#222, see Components). Set it with `balcony.set`. Doors to it are ordinary openings in that wall. `balcony.add` takes `wall`, `offset` (from the wall's low end), `width` and `depth` instead of the rect. Basement windows are ordinary openings too (`sill` high on the wall, under the grade); window wells are not modelled. Round a floor below the ground the builder adds an `Earth` object (role `ground`, shown wherever the ground is): soil from the ground down to that floor along the outside of its footprint, and the ground carried on just under the base floor where the house reaches past the basement, so a basement's floor view shows the ground meeting its cut walls, never the sky (#523).

### Blocks

`blocks:` on a floor: solid masses that are not rooms, such as a chimney core or a built-in closet that is solid or modelled elsewhere: `{rect: [x0, y0, x1, y1] | points: [[x, y] ...], height: 2.5, material: wall, name}`. `height` defaults to the floor's height. In the floor views a block is cut at the floor's `cut` like a wall: a solid mass with a filled top in the wall-cut colour, and the part above the cut an upper part that fades with the walls. In the plan it is filled like a wall. Rooms treat it as a boundary: `room.add` with `from_click` next to a block (against a wall or free in the room) leaves its footprint out of the outline. A block is a property of the floor, not of a wall: a wall is a straight line with openings, while a block is a closed area, so a ring of four walls with nothing inside was the wrong tool. Commands `block.add {floor, rect | points, height, material, name}`, `block.set {block, ...}` (null removes `height`) and `block.delete {block}`; a block is `<floor>.blocks[k]` or an alias. The Walls tool's "Low / block" option draws one with two clicks, 1.1 m high unless you choose another height or Full height (Search: "half wall", "halvvägg"). A house without blocks builds byte-identical.

**Push and pull (#223).** `block.push {block, side, by}` moves one face `by` metres out (negative: in). `side` is the number of an outline edge (edge k runs from corner k to k + 1 of `points` as written; a `rect` is 0 south, 1 east, 2 north, 3 west), `n`/`s`/`e`/`w` (the side that faces that way) or `top` (changes `height`). An edge of `points` moves along its own normal and its neighbours keep their directions; a `rect` stays a `rect`. It is refused when the outline would cross itself or get thinner than 1 cm, and when a neighbour runs the same way as the pushed edge. In the editor, a selected block has a handle on each side (plan and 3D) and on the top (3D).

**Recesses and holes (#223).** `cuts:` on a block is a list of rectangles on its faces:

```yaml
blocks:
  - rect: [3, 1, 5, 2]
    height: 2.2
    cuts:
      - {side: s, at: [0.4, 0.9], size: [0.6, 0.4], depth: 0.2}   # a recess
      - {side: e, at: [0.3, 0.5], size: [0.3, 0.3], hole: true}   # all the way through
      - {side: top, at: [0.2, 0.2], size: [0.5, 0.5], depth: 0.3}
```

On a side face, `at` is `[along the face from its left end seen from outside, above the floor]` and `size` `[width, height]`. On the `top`, both are measured along side 0 and in from it (a `rect`: east and north from its south-west corner). A recess has a `depth`; `hole: true` goes through everything behind it (from the top: down to the floor). Refused, with the reason: a cut outside its face, deeper than the block behind it (less than 1 cm would be left; use a hole), under 1 cm in any measure, or overlapping another cut. A push leaves cuts where they stand (`at` is rewritten); a cut on the pushed face moves with it. The floor view's cut and the plan show what the cut height crosses. Commands `block.cut.add`, `block.cut.set {block, cut: k, ...}` and `block.cut.delete {block, cut: k}`. Bevels, rounded edges and general boolean joins are not supported.

### Chimneys

`chimneys:` on a floor (#859): a chimney that is one thing through the house, written once, on the floor where it starts.

```yaml
floors:
  - id: basement
    chimneys:
      - name: Stack
        at: [4, 3]              # its middle
        size: [0.9, 0.6]        # along x and y; default 0.6 x 0.6
        material: brick         # default chimney
        openings:               # fireplaces: a recess in one side, on one floor
          - {floor: main, side: s, at: [0.15, 0.3], size: [0.6, 0.6], depth: 0.35}
```

It goes up through every floor of its building whose outer walls lie round it or within 1 m of it, and out through the roof. `to: <floor id>` ends it at the ceiling of that floor; where no floor is above the last one it always goes on through the roof. `above` is metres over the highest point of the roof's surface there; left out, the top is 0.7 m over the roof there, or 0.4 m over the ridge when that is higher. A chimney that stands outside the walls reaches down to the ground and is seen whole from outside.

An opening's `side` is `n`, `s`, `e` or `w`, `at` is `[along the side from its left end seen from outside, above that floor]`, `size` `[width, height]`; `floor` is by default the floor the chimney starts on. An opening that does not fit is refused as a block's cut is. One on a floor the chimney does not pass is left out, with a warning.

On each floor it passes, the chimney is what a solid block is: cut in the floor view, filled in the plan (its fireplaces shown at any cut height), a boundary for rooms, something to walk round. All its parts have one `src`, `basement.chimneys[0]`. Sections cut it or show it past the cut, elevations show one that stands against the wall, the roof plan shows where it comes out, and an IFC file has it as IfcChimney over the roof. Commands: `chimney.add`, `chimney.set`, `chimney.push`, `chimney.delete`, `chimney.opening.add`, `chimney.opening.set`, `chimney.opening.delete`.

A roof's own `chimney` (below) and blocks drawn as chimneys stay as they are. `chimney.from {roof, blocks}` replaces such parts with one chimney when that is asked for; nothing does it by itself.

### Roofs

The roofs are a level of their own, the **roof level** (#368, docs/design/roof-level.md): the last entry of `floors`, with `kind: roof` and a list of `roofs`, each over its own rectangle and resting on its own floor. It is the roof plan: every roof of the house (and of its detached buildings) seen from above. It holds roofs only (`id`, `name`, `kind`, `roofs`; no `z`, walls or rooms) and sits on the floor below: its level is the top of the house's top floor.

```yaml
floors:
  - {id: ground, z: 0, walls: [...]}
  - {id: upper, z: 2.8, walls: [...]}
  - id: roof
    name: Roof
    kind: roof
    roofs:
      - {name: Main roof, type: gable, ridge: x, pitch: 35, overhang: 0.4, material: roof_tiles, gables: brick,
         chimney: {at: [7.6, 5.4], size: [0.6, 0.6]}}
      - {name: Bay, type: shed, floor: ground, rect: [2, -1.2, 5, 0], eave: 2.45, low: s, pitch: 12, material: roof_seam}
```

A roof's keys:

| Key | Meaning |
|---|---|
| `name` | Its name; unique among the roofs. Default `Roof` (one roof) or `Roof 1`, `Roof 2` … |
| `type` | `gable` (default), `hip` (four slopes; the ridge runs along the long side, a point on a square house), `flat`, `shed` (one slope), `gambrel` (brutet tak: two slopes a side, steep below and flatter above, with five-sided gables) or `half-hip` (halvvalmat tak: a gable roof whose gables' tops are cut off by a small hip, see `hip_drop`). |
| `rect` | `[x0, y0, x1, y1]`: the walls it covers. Default: the outer walls of its floor. |
| `floor` | The id of the floor it sits on. Default: the top floor. |
| `eave` | The eaves' height above that floor. Default: the floor's height, or a floor under the roof's knee height. |
| `ridge` | `x` (the ridge runs east–west) or `y`. Default: along the long side. |
| `pitch` | Degrees. Default 35 (a shed roof 10, a flat roof 0). |
| `lower_pitch` | A gambrel's lower slopes, degrees: steeper than `pitch` (its upper slopes, default 30) and under 85. Default 60. |
| `break` | A gambrel: metres in from the eave walls, across the ridge, where its lower slopes meet the upper ones. Default a quarter of the way to the ridge. Each slope is covered 12 cm square to it, the steep one mitred to the flatter. A gambrel carries dormers and roof windows on either slope; it cannot `joins` another roof yet, but other roofs can join it. |
| `ridge_offset` | A gable roof: metres its ridge lies off the middle, positive towards the north (a ridge along x) or the east (along y), negative towards the south or west. Both slopes keep their pitch, so the longer one's eaves stay at `eave` and the shorter one's stand higher: the wall under them is carried up to them (over a floor with knee walls, its knee wall on that side is that much higher and its sloping ceiling follows). Dormers and roof windows go on either slope. A lean-to cannot continue such a roof yet. |
| `other_pitch` | A gable roof: the north (ridge along x) or east (along y) slope's pitch in degrees, when unlike `pitch`, which is then the south or west slope's. Without `ridge_offset` the ridge goes where both eaves are level; with it, the lower eaves are at `eave` and the other side's higher. `ridge_height` cannot be given then (give the pitches). |
| `hip_drop` | A half-hipped roof (`type: half-hip`): metres down from the ridge that its hips come, measured straight up. Default a third of the way down to the eaves. The hips have the roof's `pitch`; each comes down to a level eave across its gable (with its own fascia or gutter, `overhang.gables` out past the gable wall), and the gable wall stops under it. An end `against` a wall has no hip. Dormers and roof windows go on its long slopes, clear of the hips. It cannot `joins` another roof yet, but other roofs can join it. |
| `overhang` | Metres past the walls. Default 0.4. `{eaves: 0.5, gables: 0.25}` gives the eaves and the gables each their own (a hip or flat roof uses `eaves` all round). |
| `parapet` | A flat roof: the outer walls go up round it in the overhang's place, with a capping on top. `true`, the height in metres, or `{height, cap}`: from the roof's surface to the top of the capping (0.1–3; default 0.4, a usual size and no rule) and the capping's material (default `roof_metal`). It takes the façade, colours, bands and thickness of the wall under it, and the roof lies inside it. It follows the outer walls' outline (an L-shape, a curved wall) unless `follow: false`. None on the `against` sides, nor along a higher floor's wall. While there is a parapet `overhang` is kept but not used. |
| `material` | Default `roof_tiles`. |
| `gables` | The gable triangles' material. Default: the floor's façade. |
| `gutters` | The gutters' and downpipes' material. Default `roof_metal`; `false` for none. |
| `low` | A shed roof: the side it slopes down to (`n`, `s`, `e`, `w`; default `s`). |
| `chimney` | `{at: [x, y], size: [w, d], material}` (size 0.6 × 0.6, material `chimney` by default): it rises from inside the roof to 0.7 m above it. It is only what shows over the roof; a chimney through the floors is `chimneys:` on a floor. |
| `fascia` | Boards along the eaves in this material. Default: the gutters' metal strip. The boards (the metal ones too) and the ridge cap's ends stand 4 mm proud of the roof's edge, so they do not flicker through the roofing. |
| `barge` | Boards along the gables' edges, in this material. Default: none. |
| `ridge_cap` | A cap along the ridge (and down a hip roof's hips) in this material. Default: none. |
| `gable_facade` | `false`: the gable walls (and a dormer's walls) are part of the roof, not the façade, so the card hides them in floor views like the roof. Default `true`. |
| `against` | A side or a list of sides (`n`, `s`, `e`, `w`) that butt against a wall: no overhang, gutter, fascia, barge board or gable wall there. A lean-to's high side, for example. Gable, gambrel, shed and flat roofs; in the editor **Against a wall** in the roof's Properties, a tick box per side. |
| `joins` | The name of a higher roof this one runs into (a gable, hip or shed roof; the wing of an L- or T-shaped house). Its ends under that roof run on to where the two meet, and what would be under that roof is cut away, so they meet along the valleys. A hip roof has no hip at such an end, only at its free one. Its gutters stop at that roof's walls, and that roof's gutters leave a gap where this one runs in. Not for a roof along curved walls. In the editor: **Runs into (another roof)** in the roof's Properties, offered when the roof overlaps another; choosing one turns the ridge towards that roof when it ran the other way (`roof.set {joins, ridge}`). |
| `continues` | A lean-to (`type: shed`): the name of the roof it leans on. Its slope goes on in the same plane, so `pitch` and `eave` are worked out from that roof each time and must be left out; when that roof changes, the lean-to follows. Its high side stands against (or reaches in under) an eaves side of a `gable`, `hip`, `gambrel` (whose steep lower slope it continues) or `shed` roof over a rectangle, on any floor, and `low` is the side away from it. The high side counts as `against`; where the lean-to runs along the whole side, that roof (not a hip) also ends at its wall there, without overhang or gutter. Not for a flat roof, one along curved walls or one that continues another. The command `roof.set {continues: true}` finds the roof and the low side; `continues: null` leaves the lean-to where it is, with a pitch and eaves of its own. |
| `dormers` | Dormers on its slopes, see below. |
| `solar` | Solar panels on its slopes, see below. |
| `follow` | A `flat` or `hip` roof without `rect`: `true` lays it along the outer walls' outline, `false` over their bounding box. Default: along them when one of them is curved. A round plan under a hip roof gets a cone, a round end half of one. A hip roof needs an outline that bends inwards nowhere, and the walls must close; otherwise the box is used. With `dormers`, `windows` or `posts` the roof keeps to the box (`follow: true` with dormers or roof windows is an error). |
| `wall` | A `flat` or `hip` roof over one curved wall only (a bay, a round end): the wall's `id`. It stands against the straight line between the wall's ends, with no overhang or gutter there. The command `roof.add {type: hip, wall}` gives the wall an id if it has none. Takes no `rect`, dormers or roof windows. |
| `posts` | A canopy over open ground (a porch roof, a carport; needs `rect`): `true` puts square posts under its free corners (those off the `against` sides), at most 3 m apart along a free side; a list of `[x, y]`; or `{at, size, material, base}` (0.12 m, `white`, their foot above the roof's floor; default the garden's level). They reach up to the eaves. The command `canopy.add` writes such a roof (without gutters unless given). |

**Dormers** sit on a slope and cut into it. On a `hip` roof they go on the long slopes (`n`/`s` for a ridge along x) and must lie clear of the hips, which run in from the wall corners at 45°: a dormer that reaches further up the slope than it is from the nearest hip fails the build with an error. Each has its own front wall with a window and its own roof:

```yaml
dormers:
  - {type: gable, side: s, at: 1.6, width: 1.8, setback: 0.6}
  - {type: shed, side: n, at: 5.0, width: 3.0, setback: 0.4, pitch: 8, material: roof_seam, walls: boards,
     window: {width: 2.4, sill: 1.6, head: 2.2}}
```

| Key | Meaning |
|---|---|
| `type` | `gable` (default: its own small ridge running up the slope) or `shed` (one flatter slope). |
| `side` | The slope it sits on, by the way that slope faces (`n`/`s` on a ridge along x, `e`/`w` on one along y; a shed roof's `low` side). |
| `at` | Its middle along the ridge (an x on a ridge along x). |
| `width` | Along the ridge. Default 1.6. |
| `setback` | From the roof's edge over the wall up the slope to its front wall. Default 0.5. |
| `eave` | Its eaves above the floor. Default: the floor's height under a roof with knee walls, else 1.2 m above the roof at its front. |
| `pitch` | Its own roof's pitch. Default 35 (gable) or 8 (shed); a shed dormer's must be less than the roof's (on a gambrel, than the slope it meets). On a gambrel a dormer stands on the steep slope, the flatter one or across the break: its cheeks follow the slope's bend. |
| `overhang` | Its roof's overhang. Default 0.15. |
| `material`, `walls` | Its roof (default: the roof's) and its front and cheeks (default: the roof's gables). |
| `window` | `{width, sill, head}` (heights above the floor). Default: 0.5 m narrower than the dormer, from just above the roof to just under its eaves. `false`: none. |

**Roof windows** (`windows:` on a roof; gable, hip, shed, gambrel and half-hipped roofs) are rectangles lying in a slope: the slope is cut through, and so is a sloping ceiling under it (lined up to the roof where the ceiling runs flat), with a metal flashing collar, a frame and glass. `{side, at, up, width, height, frame, entity}`: `side` is the slope by the way it faces, `at` the middle along the ridge (the eave), `up` metres up the slope from the wall line to the lower edge, `height` along the slope (defaults: width 0.78, height 1.18, up 1; on a gambrel `up` runs up the steep slope to the break and on up the flatter one, a window lies wholly on one of them, and `roof_window.add` centres it on the upper slope where it fits), `frame` the sash's material (default `frame`), `entity` a contact sensor (or cover): the twin lists the window as a device of kind `window`. Commands `roof_window.add/set/remove` (older names `roofwin.add/set/delete`), e.g. `{"op":"roof_window.add","roof":"Main","side":"s","at":3,"up":1.2,"entity":"binary_sensor.attic_roof_window"}`. The Openings tool's **Roof window** choice places one on the roof under the pointer; Properties edits it. A window past the ridge, the walls or (hip roof) the hips is an error naming it. A file with no roof windows builds exactly as before.

**Solar panels** (`solar:` on a roof, #878; gable, hip, shed and gambrel roofs) lie in rows and columns on a slope, 8 cm above its covering on rails, a group an entry: `{side, at, up, rows, columns, lay, panel, peak_w, entity}`.

```yaml
solar:
  - {side: s, at: 6, up: 0.6, rows: 2, columns: 5, entity: sensor.solar_power}
```

| Key | Meaning |
|---|---|
| `side` | The slope, by the way it faces. |
| `at` | Their middle along the ridge (x on a slope facing n or s, else y). |
| `up` | Metres up the slope from the wall line to their lower edge. Default 0.5. On a gambrel it runs up the steep slope to the break and on up the flatter one; a group lies wholly on one of them. |
| `rows`, `columns` | How many up the slope (default 2) and along the ridge (default 4), 1 to 30. |
| `lay` | `portrait` (the default: the long side up the slope) or `landscape`. |
| `panel` | One panel's `[short side, long side]`. Default `[1.134, 1.722]`, the common size for house roofs. There are 2 cm between panels. |
| `peak_w` | One panel's rated power in watts, 5 to 1500. Default: 200 W a square metre of panel. Used by the study *Solar panels: shade and yield* and `home-studio solar` (docs/agent-guide.md). |
| `entity` | What they produce now (a power sensor; Live compares it with a clear sky): the twin lists the group as a device of kind `meter`. |

They keep 0.2 m from the slope's edges (eaves, gable, ridge, hip, break) and 0.15 m from roof windows, dormers and chimneys, and do not lie under or in another roof; anything else is an error that names the group and says why, also when it is the roof, a chimney or a dormer that changes. A flat roof takes none (panels on stands are not modelled), nor does a roof along curved walls. They keep `side`, `at` and `up` when the roof's pitch or size changes and go along when the roof or its building is moved, turned or copied (a copy without `entity`). Commands `solar.add/set/remove`: `solar.add` works out what is left out (the slope nearest south, its middle, as many of 2 × 4 as fit), and `solar.set` with other `rows`, `columns`, `lay` or `panel` moves them as little as it takes to fit, unless `at` and `up` are given too. The roof plan, the façade drawings, the GLB and the IFC file (as `IfcSolarDevice`) have them; sections do not, as they do not have roof windows. In the editor: **+ Solar panels** in Properties of a roof, or *Add solar panels* in Ctrl/⌘+K. A file without them builds exactly as before.

A floor under that roof gets a flat ceiling at the dormer's eaves inside it. A dormer that would reach past the ridge, stick out past the walls, or whose window doesn't fit its front is an error that names it (`roof.roofs[0].dormers[1]: ...`).

```yaml
roofs:
  - {name: Main, floor: attic, type: gable, ridge: x, pitch: 40, overhang: {eaves: 0.5, gables: 0.25},
     fascia: white, barge: white, ridge_cap: roof_metal, dormers: [...]}
  - {name: Wing, floor: ground, type: gable, rect: [3, -5, 7, -0.15], ridge: y, joins: Main, gable_facade: false}
  - {name: Lean-to, floor: ground, type: shed, rect: [10.15, 2, 12.5, 6], low: e, pitch: 12, eave: 2.5, against: w}
```

The roof for rain in the viewer is still worked out from the main roof (the largest gable or hip roof) and its eaves' overhang.

The roofs' old place still loads: `site.roofs` (a list) or the single `site.roof: {...}` is read as the roof level with those roofs (their `src` stays `site.roofs[i]`), and the roof commands change them where they are. `home-studio migrate house.yaml --write` moves them onto a roof level (without `--write` it prints the result). The edit op `roof.level {id?}` does the same move in a batch (and gives a file with no roofs an empty roof level; it changes nothing when the file has one). A file with both a roof level and `site.roofs` is an error. `roof.move {roof, by}`, `roof.turn {roof, deg}` (90, -90 or 180) and `roof.copy {roof, by?, name?}` take its dormers, roof windows, chimney and posts along (#872). The roof commands name a roof by its name, `roof.roofs[0]` (the level's id) or `site.roofs[0]` (the same index), and put a new roof on the roof level when the file has one (an empty one is `- {id: roof, kind: roof}`), else in `site.roofs`.

**A floor under the roof** (an attic or a room in the roof) takes `ceiling: {knee: 1.0}`: the roof then rests on its outer walls at that height (the knee walls), and its ceiling follows the roof's slope up to the floor's `height`, flat above that. Walls, the façade and windows stop under the sloping ceiling (a window that no longer fits is left out). The roof's gables then start at the floor's height: below it the floor's own gable walls stand, with their windows. A sloping ceiling can also be given on its own: `ceiling: {knee, slope, across: x|y, from, to, flat: [[x0, y0, x1, y1] ...]}` (the height is `knee` at `from` and `to` along `across`, rising by `slope` per metre inwards; flat inside the `flat` rectangles, such as a dormer).

### Garden features

`site.features` draws the garden as lines and areas, the way you would on a site plan. A **line** is a centre line (`points`, at least two) and a `width`; an **area** is an outline (`points`, at least three, any winding; it must not cross itself).

```yaml
site:
  features:
    - {type: road, name: Street, points: [[-12, -11.5], [22, -11.5]], width: 5}
    - {type: driveway, points: [[13, -9], [13, -6], [15.5, -3.5], [15.5, 0.5]], width: 3, radius: 2.5}
    - {type: path, name: Front path, points: [[3, -9], [3, -4.5], [5, -2.5], [5, -0.15]], width: 1.1}
    - {type: path, name: Gravel path, material: gravel, points: [[-1.5, 15], [-1.5, 13.6], [5, 12.6]], width: 0.8}
    - {type: kerb, points: [[-12, -8.94], [11.4, -8.94]]}
    - {type: edging, closed: true, points: [[-8, 0], [-6, 0], [-6, 6], [-8, 6]]}
    - {type: fence, name: Back fence, style: picket, points: [[-10, -6.5], [-10, 15], [20, 15], [20, -0.5]],
       gates: [{at: 30, width: 1.0, name: Garden gate, entity: binary_sensor.garden_gate, swing: 100}]}
    - {type: hedge, points: [[-10, -7.5], [9, -7.5]], height: 1.1, gates: [{at: 13, width: 1.3, opens: right}]}
    - {type: wall, name: Garden wall, points: [[16, 3.5], [19.4, 3.5], [19.4, 10]], height: 0.8, thickness: 0.25, material: brick}
    - {type: rail, points: [[8.85, 8.5], [8.85, 11.35]], z: 0.45}
    - {type: lawn, points: [[-10, -7], [20, -7], [20, 15], [-10, 15]], radius: 1}
    - {type: paving, name: Patio, pattern: herringbone, points: [[11, 6], [15, 6], [15, 9], [11, 9]]}
    - {type: deck, points: [[10.3, 1], [14.5, 1], [14.5, 5], [10.3, 5]], level: ground, z: -0.02, steps: e}
    - {type: terrace, points: [[1, 8.15], [9, 8.15], [9, 11.5], [1, 11.5]], height: 0.45, steps: {side: n, width: 1.6}, radius: 0.3}
    - {type: bed, fill: mulch, points: [[-8, 0], [-6, 0], [-6, 6], [-8, 6]]}
    - {type: water, name: Pond, points: [[14, 11], [17, 11], [18, 13], [16, 14.2], [13.5, 13.5]], radius: 0.8, depth: 0.6}
```

| Type | Kind | Defaults and keys of its own |
|---|---|---|
| `path` | line | `width` 0.9, `slabs`; corners rounded with a radius of its width; `kerbs`: `true` or `{material: concrete, width: 0.05, height: 0.03}` draws thin strips along both edges (also on `driveway`) |
| `road` | line | `width` 4, `asphalt`; `centre`: `dashed` (default: white dashes 10 cm wide, 1.5 m on and 1.5 m off along the centre line, in the plan and in 3D), `solid` or `none` |
| `driveway` | line | `width` 3, `pavers` |
| `kerb`, `edging` | line | a kerb 0.12 wide and 0.12 high in `concrete`; edging 0.05 wide and 0.04 high in `stone` |
| `fence` | line | `height` 1.2, `style`: `picket` (pickets on two rails, default), `board` (closed boards), `panel` (solid panels, `timber`), `mesh` (a thin wire panel between a top and a bottom rail, `steel`) or `glass` (a glass panel in steel rails, `glass`); posts at the ends, at every corner and no more than `spacing` apart (2 m; panels 1.8 m); `gates` |
| `hedge` | line | `width` 0.7, `height` 1.4, a block with soft edges and rounded bends; `gates`; `plant`, `cultivar`, `planted` (see Which plant it is) |
| `wall` | line | a garden wall: `thickness` (or `width`) 0.25, `height` 1.0, `brick`; `rim`: its coping (`concrete`; `false` for none); `gates`; `retain: {upper, lower}` makes it a retaining wall (below) |
| `rail` | line | a handrail 0.9 high on posts (`spacing` 1.5), `steel` |
| `railing` | line | a railing of its own (#762, see Railings below; on a stair `stair`, `side`, `from`, `to`, #764): `height` 1.0 (on a stair 0.9), `style` `bars` (default), `glass`, `panel`, `board`, `picket`, `mesh` or `rail` (posts, a top rail and two thin rails); `material` by style (`steel`, `glass`, `timber`, `fence`); `spacing` (2 m; panel 1.8, rail 1.5); `handrail: true`; `on: <deck or terrace uid>` |
| `lawn` | area | `lawn`: the ground minus everything on it (see below) |
| `paving` | area | `pattern`: `stretcher` (default), `herringbone`, `slabs` or `gravel`; `material` changes its colour, the pattern stays |
| `deck` | area | `height` 0.2, `decking`, `sides` (`timber`), `steps`; `under: posts` stands it on posts, open beneath (a jetty, a boardwalk; see below) |
| `bed` | area | `fill`: `soil` (default) or `mulch`; 5 cm high; `plants`: what grows in it (see Which plant it is); `soil` and `moisture`: what it grows in, where it is not as the plot (see Growing conditions) |
| `water` | area | a pond cut into the ground: `depth` 0.5, the water 10 cm below the edge, `rim`: stones round it (`stone`; `false` for none). A lake (400 m² or more) is brim-full (4 cm below) and has no rim. Points within 30 cm of the plot's edge lie on it, and a lake that reaches the edge has no bank along it: in 3D the water goes on past the plot. On sloped ground (`site.terrain`) the water lies at the lowest ground round its outline (plus `z`), and in 3D a lake, or a pond with `rim: false`, has a sloping shore: the ground runs down into the water from the outline (see docs/terrain-plan.md) |
| `pool` | area | a swimming pool (#161): straight walls from the rim down to a flat floor `depth` (1.4 m) below it, tiled in `pool_tile` (`material`), the water 10 cm below the rim, `rim`: coping 35 cm wide and 3 cm high round it (`stone`; `false` for none), `steps`: `s` or `{side, width, offset}` puts steps down inside from that side (about 25 cm risers, 30 cm treads). `z` is the rim's level above the garden's level, and with `site.terrain` it holds the ground flat there (see below) |
| `terrace` | area | a raised terrace: `height` 0.45, top `slabs`, `sides` (`stone`), `steps` |

Keys every feature takes:

| Key | Meaning |
|---|---|
| `type`, `points` | Required. |
| `id`, `name` | As for garden things: the uid is `id`, else `site:<type>:<name>` (`site:path:front-path`). The name is the type's by default. |
| `material` | A material id or `#rrggbb` (defaults above). |
| `z` | Its base above the garden's level (`site.grade`), default 0. |
| `level` | A floor id: measured from that floor's level instead. A deck or terrace with `level` has its top there (`level: ground` is a deck flush with the ground floor; add `z: -0.02` for a step down). Such a deck belongs to that floor (role `deck` in the model): the floor views below it leave it out, as they leave out its balconies. Over a room of a floor below (a carport under the ground floor's deck) it is a 25 cm slab with the room's headroom under it, not a block down to the ground, and the inspection counts it, like a balcony above, as a roof over that room (#524). |
| `radius` | Rounds the corners: an area's outline, a line's centre line (paths, roads, driveways and hedges are rounded by their width unless you give one; `radius: 0` for sharp corners). A corner is rounded only as far as its two sides allow. |
| `closed` | Lines: `true` runs on from the last point back to the first (a fence round the plot; a line whose last point is its first is closed too). |
| `entity`, `kind`, `alert`, `alert_text` | *(viewer)* As on garden things. |

A key a type does not take is an error that names the feature and the types that take it (`site.features[3] (path): 'style' is only for fence`); so are fewer points than the type needs, an outline that crosses itself, a `level` that is no floor, gates off the line or overlapping, and `steps` on a side that is not `n`, `s`, `e` or `w`.

**Retaining walls** (#160). A garden wall with `retain: {upper, lower}` holds the ground at two heights above the garden's level (`site.grade`): `upper` on its left and `lower` on its right, looking along it from its first point (each 0 when left out). With `site.terrain` (an empty `terrain: {}` will do) it is a breakline: the ground on each side of it is held at that side's height along the wall and the surface is solved as two sheets that do not pull on each other, so the ground steps sharply at the wall and is smooth away from it. Past an open end the ground rejoins the slope. The wall runs from 10 cm below the lower ground up to the upper ground plus `height`, its parapet (0 by default for a retaining wall: the top then stands 1 cm over the ground it holds, so that the grass and the wall do not share a plane), with its coping on top; it is not draped. A retaining wall takes no gates. Without terrain the wall is still built from `lower` to `upper`, on flat ground. `retain: {upper, lower, stations: [{at, upper, lower}, ...]}` varies the heights along the wall (#383): `at` is metres along its line, linear between stations (held past the first and last); the ground, the wall's mesh and the cut-and-fill follow, and the wall's top and foot slope.

**Gates.** A fence, garden wall or hedge takes `gates: [{at, width, hinge, opens, swing, open, height, material, name, entity}]`: a gap `width` wide (1.0) whose middle is `at` metres along the line from its first point, with a leaf hinged at the gap's `start` or `end` (by the line's direction; default `start`) that opens to the `left` or `right` (looking along the line; default `left`) up to `swing` degrees (90). `open` draws it open at that angle. With an `entity` (a contact sensor) the viewer swings it open while the sensor is on, as it does a door. A fence's gate is made like the fence; a wall's or hedge's is a wooden gate (`material`, default `timber`).

**A deck on posts** (#913). `under: posts` on a deck makes a jetty or a boardwalk: a thin top, the boards (its `material`, 3.5 cm) over joists and beams and a rim beam round the edge (its `sides`, 18 cm in all), open beneath, on round posts 14 cm across. The posts stand at the corners and in rows along the outline's longest edge, at most 1.9 m apart, the rows at most 2 m apart across a wide deck, all 15 cm in from the edge. Each runs from the beams' underside down to the ground under it, or, where the deck is over a `water` feature (a pond or lake), to its bottom (`depth` under the water's level), so the water shows under the jetty. Steps and a railing work as on a solid deck. `under: solid` (or no key) is the solid block down to the ground; a terrace is always solid. A deck held at a floor over a room below stays a slab. The plan draws its outline as usual and the posts under it as dashed circles. Set it with **Under it** in Properties (Solid / On posts) or `feature.set {feature, under: posts}`.

    - {type: water, name: Lake, points: [[-30, -30], [30, -30], [30, -10], [-30, -10]], depth: 1.5}
    - {type: deck, name: Jetty, points: [[-1, -16], [1, -16], [1, -7], [-1, -7]], height: 0.4, under: posts, railing: {sides: [e, w]}}

**Steps.** A deck or terrace takes `steps: s` or `steps: {side: s, width: 1.2, offset: 0}`: steps down to its base from the edge of its outline facing that side, `width` wide, centred on the edge and moved `offset` metres along it (by the outline's counter-clockwise direction). Risers are about 17 cm, treads 30 cm. **Make steps a stair** (#793, in the deck's or terrace's Steps section and in Ctrl/Cmd+K; `stair.free {from}`, `from` the feature or `all`) turns them into a stair of its own, so it can be moved, resized, given a railing (and that railing made editable) like any stair, in one undo step. It goes on the deck's floor (its `level`), else the ground floor, like front steps: a straight stair where the steps were (the same edge, width and offset, `up` towards the deck), its foot (`z`) the ground under its lowest tread (below the floor when that is lower), one riser of about 17 cm per step up to the deck's top, the deck itself being the top step (so `steps` is one less than the risers and `rise` one riser short of the top), treads 30 cm, `under: solid`, `material` the deck's and `under_material` its `sides`. The deck's `steps` go; a railing along its free sides gets a gap over that whole edge (`gaps`), so it looks as before. The stair does not follow the deck afterwards: change the deck's height and set the stair's `z`, `rise` and `steps` too. Refused for a deck without steps and for steps on an edge that is not square to that floor's walls (a stair is a rectangle along them).

**Editing after the fact (#747).** A selected feature shows a handle on each point and a **+** in the middle of each edge: drag a point to move it, or click it to choose it and press Delete to take that point away (#848); click a + to add a point there, or drag it to push that edge out or in (`feature.push`). The same is in Properties (**Shape**), in the right-click menu (**Add a point here**, **Remove this point**) and on Alt-click. With Select a ring round it turns it, in steps of 15° (Alt: free), as do R, Shift+R and **Turn by** in Properties (`feature.rotate`, #850). Hold Shift while drawing or dragging a point for straight lines (#849). Properties sets a deck's or terrace's height, its steps' side, width and offset, and its railing's style, height, sides and material; a fence's style, height and gates. So a deck drawn once can be made bigger, given more corners, or have its railing changed without drawing it again; build decks, terraces, steps, fences and hedges from these features rather than from boxes and paving rectangles in `site.outdoor`.

**Railing.** A deck or terrace takes `railing: true` or `railing: {style, height, material, sides, gaps}`: a railing standing on its top, made like a fence (`style` one of the fence styles, default `picket`; `height` 1.0; `material` as the fence's for that style). By default it runs along the free sides only: edges against the house's walls and the edge the `steps` go down from are left out. `sides: [n, e]` names the sides instead (all edges facing them). `gaps: [{side, width, offset}]` leaves an opening of `width` metres centred on that side's edge and moved `offset` along it. A railing never stands across a way up (#847): on a named side it is open by itself as wide as the deck's `steps`, and on any side where a stair of its own (`stairs` on a floor) arrives with its top within about 30 cm under the deck's; both follow when the steps or the stair move, and need no gap in the file. `component: <railing component>` in the mapping takes its style, height and material (#222, see Components).

**Railings (#762).** A railing can be a thing of its own instead of a property of a deck, balcony or stair: a `railing` line in `site.features`, so it is drawn, selected and edited like a fence (drag its points, click a + to add one, click a point and Delete to take it away). `points` is its line (`closed: true` runs it round); `height` (1.0), `style`, `material`, `spacing` and `handrail` as in the table. Where it stands: `on: <deck or terrace>` (its uid; a name is read too) stands it on that top, so it follows when the deck's height changes (renaming the deck rewrites it, deleting the deck leaves the railing where it stood, with `z`); `level: <floor id>` holds it at that floor's level (a balcony's or a gallery's railing; `z: -0.02` is a balcony's slab top); neither: on the garden, raked along a sloped ground like a fence. `z` lifts it from there. A railing with `level`, or on a deck held at a floor's level, belongs to that floor like the deck: its floor plan draws it, the floors below leave it out. In 3D it is the fence builder's posts and rails (role `deck` with that `level`, or `ground_item`; extras `feature: railing`); a plan draws it as a heavy line with a tick across it at each post; IFC writes an `IfcRailing` (`GUARDRAIL`). Not both `on` and `level`.

```yaml
site:
  features:
    - {type: deck, id: deck-1, name: Deck, points: [[8, 0], [12, 0], [12, 4], [8, 4]], height: 0.5}
    - {type: railing, name: Deck railing, points: [[8, 0], [12, 0], [12, 4], [8, 4]], style: glass, on: deck-1}
    - {type: railing, name: Gallery, points: [[1, 3], [4, 3]], level: upper, handrail: true}
```

Commands: `railing.add {points, height, style, material, spacing, handrail, on, level, z, closed, name, id, as}`, `railing.set {railing, ...}` (null removes a key), `railing.delete {railing}`, `railing.split {railing, point}` or `{railing, at: [x, y]}` (two railings with the same keys; a closed one opens there), `railing.join {railing, with}` (ends within 2 cm; both ends meeting closes it), `railing.point {railing, point, to}` / `{railing, point, remove: true}` / `{railing, after, at}`. `feature.*` works on railings too. **Make editable:** `railing.free {from}` turns the railing a deck or terrace (`from`: its feature) or a balcony (`from: upper.balconies[0]`) has as a property into railings of their own at the same place, height, style and material, and takes the property off, in one step: a deck's free sides become railings `on` the deck (the deck gets its uid written as its `id`, so they stay on it); a balcony's three free sides become one railing held at its floor (`z: -0.02`). `split: true` gives a deck or terrace one railing per side, cut at the corners, so each can have its own style (#847). `from: all` does it for every deck, terrace and balcony that has a railing (for a rebuild batch that does not know their ids). The attached forms keep working.

**A railing follows its deck.** When a deck or terrace is moved (`feature.set` with all its points moved alike, `group.move`), the railings `on` it move with it; when an edge or corner moves (`feature.push`, `feature.set`), railing points within 2 cm of it follow and the others stay. An outline with another number of points, or `railings: false`, leaves them. A confirmed or locked railing refuses the change. Garden features take `confirmed:`/`guessed:` marks (`position`, `width`, `height`).

**On a stair (#764).** A railing can follow a stair: `stair: <stair id>` (or its place, `ground.stairs[0]`), `side: left|right` (as you walk up; default right), `from` and `to` (where it starts and ends along that side, fractions of its length in plan, default 0 and 1). It has no `points` (nor `level`, `on` or `closed`): its line is the stair's railing line on that side, along each flight over its treads and round a landing the way that does not cross where a flight enters or leaves it (an L stair's outer side turns the corner, a U stair's inner side crosses the well), so it stays on the flight when the stair moves or changes shape. `height` (default 0.9) is over the treads; the posts stand on them. It belongs to the stair's floor (its plan draws it). In 3D it is built with that floor and cut at its view height like the stair (role `stairs`, extras `feature: railing`, `stair`; the part above the cut is `<name> upper`); style `rail` is the stair's own look (posts on the treads and a handrail), the other styles are the fence builder's, raked along the slope; IFC writes an `IfcRailing`. A section draws it like a stair's railing. `railing.point` moves an end along the flight (point 0 sets `from`, the last `to`; the points between are the stair's); `railing.split` (`at` or `point`), `railing.cut` and `railing.join` (two stretches of the same side of the same stair that meet) work on `from` and `to`. Deleting the stair deletes its railings. In the editor its handles are its two ends.

```yaml
site:
  features:
    - {type: railing, name: Stair railing left, stair: stair-1, side: left, style: rail}
    - {type: railing, name: Stair railing right, stair: stair-1, side: right, style: glass, from: 0.3}
```

`railing.free {from: <stair>}` (its id or `ground.stairs[0]`) turns a stair's railing into one such railing per side (`both`: two), style `rail` in its `railing_material`, or with its railing component kept (`component: <id>` and the mapping's own keys but `side`); the stair gets an `id` (`stair-1` ...) when it has none, and its own `railing` goes (to none: removed, or `none` when a stair component gives one). `from: all` takes stairs too. `railing.free {from: upper.voids[0]}` turns a void's guard into flat railings held at its floor (style `rail`, posts at most 1.1 m apart, its height and material or component) and sets `guard: false`; `all` leaves voids alone. Properties (a stair's Stairs section, a void's Floor opening) and Ctrl/Cmd+K have **Make railing editable** for both. A stair's attached railing (`railing: left|right|both`) keeps working.

**What lies on what.** Everything follows the garden's level. The flat things lie just above it, each a little higher than the last kind so nothing shares a plane: a lawn 1 cm, paving and roads 2 cm, driveways 2.5 cm, paths 3 cm, beds 5 cm. A lawn is its outline minus the house (the base floor's and lower floors' outer walls and rooms), every other feature on it except fences and rails (earlier lawns too), the ramps (`site.ramps`), and flat garden things (`paving`, `water`, `flowerbed`, `stones`, `shed`). A pond or pool is cut out of the ground plate. With `site.terrain` a pool pins the ground round it: the normalizer derives a flat pad from its outline plus 45 cm (the coping and a margin) at height `z` above `site.grade`, so the ground stays level at the rim and the terrain falls away from it. The pad is not written to the file and is not a terrain control (the plan and `terrain.*` commands do not list it); a pool with `level` is not pinned. A pool partly or wholly outside `site.plot` is clipped to it. Paths that cross each other lie a hair apart (the later one higher).

**What belongs to a building (#857).** An entry of `site.features` or `site.outdoor` may have `building: <name>`, a detached building's name as its floors write it, or `building: house` for the house's own floors. It then goes with that building: `building.move`, `.turn`, `.place` and `.copy` move it round the same point of the site (a copy gets copies, with ids of their own), "Save to My houses" keeps it, and `building.import` and "Try a house here" bring it. The railings `on` a belonging deck go along without the key. A turn renames the sides a deck's steps and railing name (and is refused at an angle where no side names the edge), a `rect` garden thing turned is written as `at`, `size` and `rot`, and confirmed positions are expected moved along. Renaming the building renames the reference; deleting it (or its last floor) keeps the things and removes the reference (`kept`); a thing held at a deleted floor's `level` keeps its height as `z`. `building.refresh` leaves them as they are. A reference to a building that is not there is warned about. Set it with `feature.add`/`feature.set` or `item.add`/`item.set` (`building`, null removes it), or with **Belongs to** in Properties; the editor offers it when a deck, terrace or garden thing is drawn or placed against a building's wall. Ramps, plantings and ground lines cannot belong to a building. In a My houses file `building: house` marks what comes with the house, and `site.grade` says how high its floors stand over the ground. Without the key nothing changes.

**A garden thing on a raised level.** An entry of `site.outdoor` with `level: <floor key>` (a raised terrace's paving, its steps, rails and furniture) belongs to that floor: floor views show it with that floor and hide it below, as decks in `site.features` are. Set it with `item.add` / `item.set` (`level`, null removes it). Without a `z`, its own or its component's, it stands on that floor's level, also when the home is up in its building (`site.within`) or the ground slopes (#925). A `z` that is written is a height over the ground, as for every garden thing. The simplest for a balcony, or a deck at a floor's height, is the floor's own `furniture`: it stands on the floor, is drawn on its plan and is not "outside every room" there.

**Paving in `site.outdoor`.** With `site.terrain`, an outdoor `paving` item (`{type: paving, rect, material: asphalt}`, a street or a yard) is draped like the garden's paths: built as a flat plate at `site.grade`, cut along the ground grid's lines and cell diagonals, and each vertex lifted by the ground there, so it follows the slope across the whole rect (the plate keeps its thickness `h` above the ground) instead of standing half-buried at its centre's height. Other outdoor things stand level at their middle's ground. Without terrain nothing changes (byte-identical).

Each feature is one object in the model named by its `name`, with `role: ground_item` (the viewer counts it as the garden) and `src`, `uid` and `feature` (its type) in its extras; a gate is an object of its own with its origin on the hinge (uid `<feature>:gate-1`, src `site.features[3].gates[0]`), and `kind: door`, `entity_id` and `swing` when it has an entity. Paving's pattern goes into its material's `pattern` (`pavers_herringbone`, `pavers`, `slabs` or `gravel`), which the viewer draws.

**Commands.** `feature.add {type, points, ...}` (types: path, road, driveway, kerb, edging, fence, hedge, wall, rail, lawn, paving, deck, bed, water, terrace, pool), `feature.set {feature, ...}` (null removes a key), `feature.push {feature, edge, by}` (#747: moves one edge `by` metres across itself, its neighbouring edges keeping their directions; an area's edge out, negative in, so a deck or terrace grows or shrinks on that side; a line's segment to its left looking along it, a free end straight across; `edge` is the number of the edge from point k to k + 1, or for an area `n`/`s`/`e`/`w`), `feature.rotate {feature, by, about}` (#850: turns it `by` degrees, + counter-clockwise, about `about: [x, y]` or its middle: an area's centroid, a line's middle by length. Points go to the millimetre and quarter turns are exact. Gates, widths and heights stay where they are along the line; the sides its `steps`, `railing.sides` and `railing.gaps` name are renamed so that they stay on the same edges, and a turn is refused when no side names an edge any more, as at 45° sharp; the `railing`s standing `on` it turn with it), `feature.delete {feature}`, `gate.add {feature, at, width ...}`, `gate.set {gate, ...}`, `gate.delete {gate}` and `ground.add {surface: grass|gravel, points}` (a lawn, or paving in gravel) change `site.features` through `home-studio edit` and the editor's Site tools (one undo step each). A feature is named by its uid, its name, `site.features[i]` or an alias (`as`); a gate by `<feature>.gates[k]`. The normalizer's messages above are the commands' errors; see `edit --help`.

**Placed garden things made drawn ones (#861).** `item.to-feature {id}` turns a placed `paving`, `hedge`, `fence`, `water` or `flowerbed` in `site.outdoor` into the drawn entry in `site.features` that looks like it. It happens only on request (the button **Make it a drawn area**, the right-click menu, Ctrl/⌘+K, the command line), never when a house is opened; `check` says once, as information, how many could be. The entry moves with its comments and keeps its id (now written as `id:`), name, `entity`, material, height, `level` and place; its `rot` is taken into `points`, `confirmed`/`guessed`/`provenance` follow as the drawn kind's quantities (a confirmed one needs `unlock`), and `house_parts` members given by place are named by id. Paving becomes `paving` (its pattern taken from the material), or a `deck` when thicker than 8 cm or held at a floor's `level`; a hedge a two-point `hedge` (the leafy bumps on top are not drawn); a fence a two-point `fence` with `style: board`; water a `water` outline of 32 points (lying 10 cm below the ground, its stones drawn as one edge); a flowerbed a `bed` with `colors` and `density`, which draw flowers and low shrubs on any bed (colors: material ids or `#rrggbb`; density per m², 0 to 30, 7 with colors alone). A hedge keeps `plant`, `cultivar` and `planted` (a drawn hedge does not grow in a simulated season), and a flowerbed's become the bed's `plants`. Refused with the reason: a thing drawn from a 3D model or following a component, one with `mature_years`, a flowerbed with a variety or planting date but no `plant`, one with settings the drawn kind has no key for, a hedge, fence, pond or bed held at a `level`, and thick paving on sloping ground.

### Plantings

`site.plantings` are areas planted with a brush (#254). The plants are not in the file: they are grown when the house is built, from the planting's seed, so the same file always gives the same garden.

```yaml
site:
  plantings:
    - {id: border, mix: [{species: shrub, weight: 3}, {species: grass, weight: 1}], area: {stroke: [[-2, -3], [-2, 7.5], [14, 7.5]], width: 2.2}, spacing: 1.0, density: 0.9, seed: 4}
    - {id: grove, species: birch, area: [[-3, 8], [15, 8], [15, 15], [-3, 15]], spacing: 2.6, density: 0.8, seed: 11,
       overrides: {40: {removed: true}, 41: {at: [4, 12], scale: 1.3, species: conifer}}}
```

| Key | Meaning |
|---|---|
| `id` | Required, unique. Overrides and commands name the planting by it. |
| `species` or `mix` | One of `tree`, `birch`, `conifer` (a spruce), `pine`, `shrub`, `boxwood`, `grass`, `column` (built as the garden's `tree` and `bush` things), or `[{species, weight}]` picked at random by weight. |
| `area` | An outline `[[x, y] ...]`, or a brush stroke `{stroke: [[x, y] ...], width}` (everything within `width / 2` of the line). |
| `spacing` | Metres between plants (default: about the largest species' spread). Places lie on a hexagonal grid this far apart. |
| `density` | 0 to 1 (1): the share of places that get a plant. |
| `seed`, `jitter`, `scale_range` | The random seed (0), how far a plant strays from its place in spacings (0.35), and its size range (`[0.85, 1.15]`). |
| `overrides` | Single plants by their index: `{removed: true}`, or `at`, `scale`, `species`. |
| `plant`, `cultivar`, `planted` | Which plant they all are and since when (see Which plant it is). `species` says only how they are drawn. |

A plant is left out where it would stand on the house or another building (with 20 cm to spare beyond its spread), on a path, road, driveway, paving, deck, terrace, pond, pool, garden wall, hedge, fence, kerb or ramp, outside the plot, or under a tree or bush placed by hand in `site.outdoor` (which is never moved). Each place has its own random stream, so its index and plant stay the same when something else changes. More than 400 plants in one planting are thinned by widening the spacing, with a warning.

**Commands.** `planting.add {species | mix, area | stroke + width, spacing, density, seed, plant, cultivar, planted, id}` (without an id: `planting-1` ...; without a seed one is made from the id), `planting.set {id, ...}` (null removes a key), `planting.erase {id, at, radius}` (the eraser: marks the plants within `radius` of `at` removed), `planting.override {id, index, removed, at, scale, species}` (`reset: true` drops the plant's override) and `planting.delete {id}`; one undo step each.

### Which plant it is

A tree in the file is a shape and a bush a clump. These optional keys say which plant it is (#1014). They never change how it is drawn.

```yaml
site:
  outdoor:
    - {type: bush, at: [-9, 1], r: 0.9, plant: syringa-vulgaris, cultivar: Mme Lemoine, planted: 2019}
  features:
    - {type: hedge, points: [[-18, -10], [0, -10]], plant: fagus-sylvatica, planted: 2015}
    - type: bed
      name: Long bed
      points: [[-12, 0], [-6, 0], [-6, 6], [-12, 6]]
      plants:
        - {plant: hosta-sieboldiana, count: 3}
        - {plant: salvia-nemorosa, cultivar: Caradonna, count: 7, planted: 2024-05-12}
```

| Key | Meaning |
|---|---|
| `plant` | The plant's id: lower case letters a to z, digits and hyphens, most simply its botanical name (`syringa-vulgaris`). Any id of that form is valid, also for a plant that Home Studio does not know. |
| `cultivar` | The variety, as text. |
| `planted` | When it was planted: a year, `YYYY-MM` or `YYYY-MM-DD`. A placed tree, bush or hedge, and a planting, also grows from then in a simulated season. |
| `plants` | Beds only: a list of `{plant, count, cultivar, planted}`, one per kind of plant in the bed. Only `plant` is required; `count` is a whole number from 1. A vegetable has an entry for each year it is grown there, with that year as `planted`; the entries of earlier years stay, as crop rotation is worked out from them (`garden kitchen`, #1017). |

`plant`, `cultivar` and `planted` go on a `tree`, `bush`, `hedge`, `flowerbed` or `planter` in `site.outdoor`, on a drawn `hedge` and on a planting; a drawn `bed` has `plants` instead. A tree, bush, hedge or planting whose middle lies inside a drawn bed counts as standing in it, and needs no entry in the bed's list. A `plant` or `cultivar` of the wrong form is an error that names the place. A `planted` that cannot be read is an error on a drawn hedge, in a bed's list and on a planting; on a thing in `site.outdoor` it is a warning in `check`, and the thing does not grow.

**Commands.** `item.add` and `item.set` (`plant`, `cultivar`, `planted`), `feature.add` and `feature.set` (the same on a hedge; `plants`, the whole list, on a bed), `planting.add` and `planting.set`; null removes a key. `item.replace` drops them, since another piece is another plant. In the editor they are in Properties, under **Which plant** and, for a bed, **What grows here**; a name typed as "Syringa vulgaris" becomes its id. `home-studio garden list house.yaml [--json]` lists everything planted, bed by bed. `home-studio garden calendar` and `garden gaps` show the year of the named plants (docs/garden-plan.md, The year chart).

### The garden journal

What was done in the garden and what was seen there (#1016) is not in the house file. It is in a private file beside it, `<house>.garden.yaml` (`private/garden.yaml` in a project folder), written by `home-studio garden done` and `garden observe`, or by hand; comments are kept. No export, published or shared page has it, and an archive only with `--for myself` or `--private`. Keep it out of version control: beside a loose house, add `*.garden.yaml` to your `.gitignore`.

```yaml
format: home-studio-garden/1
tasks:
  - {task: prune, thing: lilac, date: 2027-06-20, year: 2027, note: three old stems}
  - {task: divide, thing: round-bed, plant: hosta, date: 2027-04-18, year: 2027, skipped: true}
observations:
  - {thing: lilac, what: bloom_start, date: 2027-05-24}
  - {plant: galanthus-nivalis, what: bloom_start, date: 2027-03-02, note: by the south wall}
```

| Key | Meaning |
|---|---|
| `tasks` | `task` (a care task of docs/garden-plants.md, `prune`, or `establish`: the watering of the first season), `thing` (the id of the thing, or of a bed) and `date` are required. For a bed, `plant` says which plant in it; without it, all of them. `planted` tells two rows of the same plant in a bed apart. `skipped: true`: decided against. |
| `year`, `time` | Which task it answers: the year its time begins in, and 2 for the second time that year. Left out: the one nearest the date. |
| `observations` | `what` is `bloom_start`, `bloom_end`, `leaf_out`, `autumn_colour`, `harvest`, `lost` or `other`; `date`; and a `thing`, a `plant` or both. They are kept; nothing reads them yet. |

Of two entries about the same task the last one in the file counts.

### Ramps

`site.ramps` are drives sloping down to a garage door below the garden, between retaining walls:

```yaml
site:
  ramps:
    - {name: Driveway ramp, points: [[-6.8, -1.25], [1.3, -1.25]], levels: [0, -1.8], width: 2.5, material: "#7a4536",
       walls: {height: 0.3, thickness: 0.2, material: concrete}}
```

| Key | Meaning |
|---|---|
| `points` | Its centre line, from the top end down (two or more points). |
| `levels` | The surface's height at each point, metres above the garden's level; straight between them (a flat landing is two points at one level). Or `from` (default 0) and `to`: the ends, the rest by length. |
| `width` | Between the walls, default 3. |
| `material` | The drive, default `pavers`; under it a 20 cm concrete slab. |
| `walls` | Retaining walls along both sides: `{height, thickness, material, sides}` (0.3 m above the ground beside it, or above the drive where that is higher; 0.2 m; `concrete`; `both`, `left` or `right` looking down). `false`: none. |
| `id`, `name` | The uid is `id`, else `site:ramp:<name>`. |

The ramp and its walls are cut out of the ground plate. The site plan draws it with an arrow down the slope and its gradient.

### Terrain

`site.terrain` shapes the ground over the plot (docs/terrain-plan.md). Without it the ground is flat at `grade`, as before. Heights are metres **above `site.grade`**, so changing `grade` moves the garden and its terrain together.

```yaml
site:
  grade: -0.3
  plot: [-12, -10, 18, 14]
  terrain:
    corners: [-1.2, -1.6, 0.8, 1.2]   # the plot's SW, SE, NE, NW corners: a plain slope
    points:
      - {name: Knoll, at: [14, 10], h: 1.4}
    lines:
      - {name: Bank top, points: [[-12, 8], [-2, 8.5], [8, 7.5], [18, 8]], h: 0.6}
      - {name: Patio pad, points: [[0, -5], [6, -5], [6, -1], [0, -1]], closed: true, flat: true, h: 0}
    step: 0.5
    tension: 0.35
```

| Key | Meaning |
|---|---|
| `corners` | Spot heights at the plot's SW, SE, NE and NW corners. A sloping lot is just `corners`. |
| `points` | Spot heights `{name, id, at, h}`; `at` lies inside the plot. |
| `lines` | Contour lines `{name, id, points, h, closed, flat}`: every point on the line is at `h`. Two or more points inside the plot; a `closed` line three or more, not crossing itself. A closed line with `flat: true` is a **pad**: all the ground inside it is level at `h` (a patio, a house platform). A pad shapes only the ground near it: a smooth bank out to 5 × its rise over the ground without it (at least 2 m; the same round a retaining wall on a plot with pads); past that the ground is where the other controls put it, at grade on a plot with no other heights (#730). |
| `step` | The grid's spacing, 0.1 to 5 m (0.5). Use 1 for large plots. |
| `tension` | 0 is the smoothest surface (it may bulge past the controls), 1 the tightest (never past the highest or lowest control, but creased at them); 0.35. |
| `sculpt` | Height offsets the sculpting brushes add to the surface (below). Absent: none. |
| `import` | Where heights from a file do not go (#798): `{exclude: [outline, ...], keep_clear: [feature, ...]}`. `exclude` holds outlines on the plan (three or more `[x, y]`), `keep_clear` garden features by name or id (an area feature's outline, a line feature's line and width). Written by `terrain import --exclude/--keep-clear`, `geo fetch-heights` and the op `terrain.import` (`exclude`, `keep_clear`); every later import keeps out too (below). |

The surface is smooth and passes through every control (a spline in tension on the grid, src/geom/terrain.ts). Ids are `id`, else `site:terrain:<name>`; unnamed controls are `Point 1`, `Line 2`, `Pad 3` by position. Errors: a control outside the plot, an unknown key, a short line, a crossing closed line, `flat` without `closed`, a step that makes too fine a grid. Lines at different heights that cross or touch give a warning: the ground steps there. **Pads must not conflict:** two flat pads at *different* heights may not nest, overlap, or pin the same grid node (pads closer than about a grid step), because a pad is level and the solver would silently average them; normalization fails with an error naming both pads and their heights. Rule: no inner-wins raised platforms inside a bigger pad; make the terrace a ring, or keep the pads apart. Pads at the same height may nest or overlap freely, and disjoint pads are unaffected. `terrain.line.add`/`set` refuse a conflicting pad.

The [slope cottage fixture](../test/fixtures/terrain/house.yaml) combines four corner elevations, a spot height, a contour across the plot, a flat patio pad and an approach path. Open its folder in the editor and switch to Site to inspect the plot. A plain `home-studio inspect <file>` includes a compact `result.site.terrain` summary on houses with terrain.

**Commands.** `terrain.set {corners, step, tension}` (null removes a key), `terrain.point.add {at, h, name, id, as}`, `terrain.point.set {point, ...}`, `terrain.point.delete {point}`, `terrain.line.add {points, h, closed, flat, name, id, as}`, `terrain.line.set {line, ...}`, `terrain.line.delete {line}` and `terrain.level {points | feature, h, name}` (#771: a flat pad over an outline or an area feature, at the ground's height there unless h is given; the same outline again changes that pad), one undo step each, in `home-studio edit` and the editor. A control is named by its uid, its name, `site.terrain.points[i]` / `site.terrain.lines[i]` or an alias.

**Heights from a file (#385).** `source: import` on a spot height or contour line says that it came from a height file (`home-studio terrain import`, or **Bring in heights from a file…** in the editor): the next file replaces it. Moving it or changing its height drops the key, and it then stays like any other. Only heights on the plan are stored, never the file's coordinates. How the file is placed and thinned: [terrain-plan.md](terrain-plan.md#import-of-elevation-data).

**The same in a batch (#765).** `{"op":"terrain.import","file":"house.heights.tif","datum":24.6,"replace":true}` brings the file in when the batch runs, with the same function as `terrain import` and `geo fetch-heights`, so the ground is the same, and replaying the batch on the same file gives the same bytes. `file` is relative to the house file and stays in its folder: `..`, absolute paths and links that lead out are refused, as is a missing, unreadable or larger than 64 MiB file, and then nothing is written. Placement: the survey points; `by: "geo"` places by `site.geo` (the file says its system, else `crs`); `origin: [E, N]` with `rotate` places by hand. Height: `datum` is the house's zero above the sea, `garden_height` the garden's level (`site.grade`; what `--datum` means on the command line), at most one of them or both agreeing; neither when `site.datum` or the survey points say it; `guess: true` when nobody knows (the ground at the house goes at the garden's level). A height given is kept in `site.datum`. Also `interval`, `replace`, `units`, `crs`, `field`. **Where the heights do not go.** The heights keep two grid steps (`2 × step`) clear of the ground that stays: spot heights and lines made by hand, flat pads (and none inside them), pools, retaining walls, and ramps (`site.ramps`: their width and walls round the centre line), so a ramp's walls and railing follow the ground the house says, not a piece of the file. `exclude: [[[x, y], ...], ...]` (one outline alone will do) and `keep_clear: ["Yard", ...]` keep them out of more, inside and the same margin round it; both are kept in `site.terrain.import`, so a later `terrain.import`, `terrain import` and `geo fetch-heights --write` keep out without saying it again; `[]` takes them away. A ground made level by hand there (two flat pads, say) then stays as it is: `{"op":"terrain.import","file":"house.heights.tif","replace":true,"exclude":[[[-4.7,0],[0.125,0],[0.125,3.4],[-4.7,3.4]]]}`. On the command line `--exclude '[[x,y],...]'` (JSON, repeatable) and `--keep-clear NAME` (repeatable). The change says in words what came in. It works with `home-studio edit` and the MCP `dry_run` and `apply`; proposals, alternatives and the editor refuse it.

**Sculpting.** The brushes Raise, Lower, Smooth and Flatten (the Terrain tool's Sculpt choice, and `terrain.sculpt`) do not add controls. Their work is a grid of height offsets added to the surface the controls make:

```yaml
    sculpt:
      cell: 0.5                     # the grid's spacing in metres, anchored at the house's origin
      rows:                         # south to north; values run east from x, one every cell
        - {y: 2, x: 11.5, h: [0.018, 0.095, 0.187, 0.095, 0.018]}
        - {y: 2.5, x: 11, h: [0.018, 0.095, 0.25, 0.25, 0.246, 0.054]}
```

- A stroke changes values in the grid, so the file grows with the area sculpted, not with the number of strokes. A new grid takes the terrain's `step` as `cell`, doubled for large plots so the plot has at most 40,000 cells. An offset is at most 20 m either way. Changing `step` later keeps the grid.
- **What you placed stays put.** On and next to corner heights, spot heights, contour lines, pads, retaining walls and graded paths the offsets count as nothing: none within 1.5 grid steps, all of them from a further 1 m (two steps, if that is more). This is applied when the ground is solved, so a control added after sculpting is met exactly too. Where controls lie close together (a survey's contour lines) there is little room to sculpt.
- A house with no terrain can be sculpted: the flat ground at `grade` takes the offsets. Buildings, ponds, pools and ramps cut into the sculpted ground as before.
- `terrain.sculpt {brush, points, radius, strength, falloff, height}` is one stroke and one undo step. `brush` is `raise`, `lower`, `smooth` or `flatten`; `points` the path, inside the plot; `radius` 0.25 to 100 m (2); `falloff` the share of the radius that fades out (0.7, 0 is a hard edge). `strength` is metres at the centre for raise and lower (0.25, at most 5) and 0 to 1 for smooth and flatten (0.5). `height` (flatten only) is above the garden's level; without it the stroke takes the ground at its first point. How densely the path is sampled makes no difference. `terrain.set {sculpt: null}` removes all sculpting.

```sh
home-studio edit house.yaml --write --op '{"op":"terrain.sculpt","brush":"raise","points":[[10,9],[12,10]],"radius":3,"strength":0.4}'
```

**Ground query.** `home-studio query house.yaml ground x,y [x,y ...] [--json]` reads the solved ground at points, the same sampler the builder uses. Each point gives `{x, y, z, above_grade, outside}`: `z` is the world elevation, `above_grade` is `z - site.grade`, and `outside` is true when the point lies outside `site.plot`. A point on a spot height (within 5 cm) or inside a flat pad also gives `control`, the control's name. Outside the plot the height is the ground at the nearest point of the plot's edge, so it is a clamped edge height, not an extrapolation. A plot without terrain is flat: `z` is `grade` and `above_grade` is 0. Points are in metres; the text form prints one line per point.

Read the ground under a footprint before you place a building or a pad, then pass the height you want:

```sh
home-studio query house.yaml ground -11.4,-9.2 -5.6,-9.2 -11.4,-3 -5.6,-3 --json
# the highest corner is z -0.469 (above_grade -0.169): build the garage's floor there
```

```json
[{"op":"building.add","building":"Garage","rect":[-11.4,-9.2,-5.6,-3.0],"height":2.6,"z":-0.469,"facade":"panel_white","as":"garage"}]
```

On a site with terrain, `building.add` defaults `z` to the highest ground under its rectangle (on flat ground: the garden's level, `grade`); pass `z` (an absolute floor height) to choose another. A pad's `h` is above `site.grade`, so for a pad give the `above_grade` you want, not `z`.

**Sitting a building on the ground (#158).** `building.settle {building, clearance}` moves all of a building's floors by the same amount so its base floor sits at the highest ground under its footprint (the outer walls of the base floor) plus `clearance` (default 0.05 m). `building` is a detached building's name, or `house` (or left out) for the house's own floors, the ones without a `building:` key. One undo step. `building.pad {building, margin, name}` adds a flat closed contour line (`terrain.line.add`, `closed`, `flat`) round the footprint plus `margin` (default 0.5 m) at the base floor's level (`h` is the floor's `z` minus `site.grade`); it is refused where the plot or another pad does not allow it. The editor has both as buttons ("Sit on ground", "Pad round this building") in House settings ▸ Ground and foundation, for the building chosen there.

**Moving, copying and turning a building (#601).** A detached building is one rigid thing:

```json
[{"op":"building.move","building":"Cottage","by":[-3,2]},
 {"op":"building.turn","building":"Cottage","deg":90},
 {"op":"building.copy","building":"Cottage","name":"Guest cottage","by":[12,0]}]
```

`building.move {by | to}` (`to`: where the south-west corner of its base floor's outer walls goes) and `building.turn {deg}` (about the middle of its footprint, + counter-clockwise) take all its floors with everything on them, and its roofs. By 90, 180 or -90 degrees the numbers are written anew; any other angle gives the building a place of its own (`buildings:`, below) and leaves its numbers alone. Sides (`n`, `e`, `s`, `w`), `rot`, numeric `facing`, ceiling axes, roof ridges and dimension keys turn with it; a turn may write out a direction that was only implied (a door's swing, a stair's `up`, a ridge). The floors' `z` follows the ground under the building (`keep_z: true` keeps it). Confirmed measurements keep their values and marks: no length changes. A confirmed floor `z` that would change on a slope is refused like any change to it.

What the building holds moves with it: walls, openings, rooms, stairs, furniture, devices, lamps, sensors, floor openings, blocks, chimneys, balconies, electrical points, build-up zones, saved and automatic dimensions, ceiling lines, the floor's underlay, its roofs (ridge, low side, against, chimney, dormers, roof windows, posts), constraints inside it (a gap's axis, a centre rule's side) and `grid` (fuse box) when it stands in it. Garden things and features that **belong to the building** (below) go with it too. What stays where it is, and is listed in the result's `stays`: other garden things and features, ramps and ground lines within a metre, saved views and walkthroughs on its floors, section cuts beside it. A move is refused when a gap constraint or a roof's `joins` would reach from inside the building to outside.

`building.copy` gives new floor ids, room keys, ids and roof names, and copies the roofs and the constraints inside it. It has no Home Assistant entities or areas, no certainty marks, provenance or install history; `dropped` lists what was left out. Views, collections, circuits, sheets and section cuts are not extended to the copy. Components are shared by name. Saved proposals (`<house>.alts`) are not rewritten: one made before a move may be refused on adopting it.

`building.import {template, params | text, name, at, rot, building, keep_entities, id_prefix}` (#602) adds a detached building from a template (`home-studio templates`) or from another house file (`text`: the whole file; `home-studio building import <house> <other.yaml>` reads it for you). It brings the other house's floors without `building:` (or, with `building`, one of its detached buildings), the roofs on them and the materials, components, door and window styles and models they use. `at` is the middle of its footprint on the site; without it the building goes beside the house on free ground, on the plot and clear of the other buildings. `rot` gives it a `buildings:` entry; its numbers stay as written. Its floors sit as high above the highest ground under it as they did above their own. Ids, room keys, floor ids, door and roof names are renamed only where they clash with this house's; `id_prefix` gives every id the prefix. The result has `ids` (old to new, the renamed ones), `dropped` (the other file's `site` keys, `map_position`, `entities` and `areas` unless `keep_entities`, its other `buildings`, `materials` and other definitions this house has with other values (this house's stay), `defaults` that differ, and `other` top-level lists such as constraints and views) and `needs` (model files and pictures it names by a relative path; the command line copies them next to the house). One undo step.

**A building linked to its file (#641).** With `file` beside `text` (the command line gives it), the building keeps a link to that file on its entry: `buildings: [{name: Guest, source: {file: parts/cottage.yaml, building: Shed, hash: <sha256>, ids: {g-s: g-s, ground: guest, ...}, copy_hash: <sha256>}}]`. `file` is relative to this house file (absolute and home paths are refused), `building` the file's detached building it came from (left out: its main house), `hash` the file's sha256 when it was placed or last refreshed, `ids` every id of the file and the id it has here. `building.refresh {building, text}` brings that file's present state in: the same floors re-imported where the building stands now (its place, a move or turn since then, its height), with the same ids for the same elements, fresh ones for new elements, and what the file no longer has removed. Its result lists the element keys `added`, `removed` and `changed`. A confirmed measurement here wins: the element is kept as it is and listed in `conflicts` (`{id, quantity, here, file}`, or `removed_in_file`). Home Assistant bindings on the copy (`entity`, `ha`, a room's `area`, installs and any other entity reference) are real twin data: they stay, matched by id, and are never listed as overwritten; the file's own bindings come in only where the copy has none. `copy_hash` is a fingerprint of the copy when it was placed or last refreshed, the same after a move or turn and leaving out bindings and certainty marks: when the copy still has it, the result says `untouched: true` and nothing here is overwritten. Other edits made here are replaced by the file: when the file is unchanged since it was placed they are exactly `overwritten`; when it changed too, `warning` says that edits made here are replaced. One undo step. `home-studio building source <house> <building>` shows the link and whether the file changed; `home-studio building refresh <house> <building> [--dry-run]` reads the file and refreshes. The link names a path on this computer: `pack` (unless `--private`) and the editor's archive export leave it out and say so ("left out: the link to <file> (a path on this computer)"), and the 3D view, twin, IFC and shared pages never carry it. A house published to Home Assistant keeps it, so the editor there shows where the building came from.

The house itself cannot be moved: it is not a building in the format, just the floors without `building:`. In the editor, drag a building on the site plan (Select tool; Escape cancels), or choose it in the House tab; a bar turns, copies and deletes it.

**Soil over an opening.** On a site with terrain, `check` (and every load, `edit` and the editor's House settings) warns when the ground just outside an outer wall (15 cm out, at the middle of a door or window) is more than 2 cm higher than the door's threshold or the window's sill: `soil covers the door on ground.walls[2] at 3.4 m: the ground outside is 0.35 m above its threshold`. Flat sites are not checked.

`home-studio preview house.yaml --view plan --floor site --out site.png` draws the site plan (with `--underlay` over its reference picture, to check outlines against an aerial photo): the plot, the house's walls and rooms, the features (gates with their swing, fence posts, steps), the outdoor things and their names (`--layers ids` for uids; `--focus` a feature or thing to crop to it).

## Floors

A floor may be empty while a batch builds the house (`floor.add` for every floor, then their walls); the file as a whole needs walls somewhere, unless `site.plot` is given (an empty lot: a new house, the practice house), and `check --strict` warns about the lowest floor without walls.

```yaml
floors:
  - id: ground                 # any key; floors go bottom to top, named by `name`
    name: Ground floor
    z: 0                       # the floor's level
    height: 2.5                # ceiling height
    ceiling: {knee: 1.0}       # optional, for a floor under the roof (see Roofs)
    facade: brick              # the outside skin of the outer walls (a material), or false
    above: closed              # optional: someone else's slab lies over this floor (a flat under a neighbour): never "open to the sky" in tour, health or check, and no heat lost through that ceiling in `heatloss`; the apartment template sets it. Only `closed` or left out
    below: closed              # optional, on the lowest floor of a building only: someone else's flat lies under it, so `heatloss` counts no loss through its floor to the ground; the apartment template sets it. Only `closed` or left out; on a higher floor it is ignored with a warning
    corner_boards: {material: white, width: 0.12}   # optional: boards on the façade's corners, over the house's; true or false too (Corner boards below)
    facade_from: 1.8           # optional: where the skin starts, metres above the floor (a basement under the garden: plain wall below)
    walls: [...]
    rooms: [...]
    stairs: [...]
    furniture: [...]
    devices: [...]
    lamps: [...]
    motion: [...]
    leaks: [...]
    power: [...]
```
**Ceiling height** is the floor's `height`, else `defaults.height`. Every wall of the floor is as high as that, except an inner wall with a lower `height` of its own (below). A wall's `top` is its own and counts only for how high an outer wall's façade goes (and in quantities). When a ceiling height changes (`floor.set height`, `house.set defaults.height`, the House tab, House settings, a measuring session), a `top` equal to the old height is moved to the new one; any other `top` stays, and so does one marked confirmed. The result's `walls` lists them as `followed`, `kept` and `confirmed`, and the editor says so. No floor is moved unasked. When the next floor of the same building, over this one in plan, is more than 0.5 m above the ceiling or below it, the result's `level` gives `gap` (metres, negative: the ceiling reaches into the floor above), `leaves` (the gap the move leaves: the one there was before the change when that was 0 to 0.5 m, so a house drawn flush stays flush, else 0.2 m, what a default stair climbs past the ceiling), `subject` (the floor that would move), `moves` (every floor that would), `by` (how far, up positive), the `floor.set` `commands` that do it and `confirmed` (levels that may not move); the House tab offers the same as one button. The building's base floor (the lowest at or above ground) stays where it is: over it the next floor and those above move; a cellar moves itself, with the cellars under it, to sit under the floor above. The editor remembers the earlier gap while the house is open, so its toast and House tab note offer the same move; after a reload the note offers 0.2 m. What stands on a floor is measured from it and goes along; what has a height of its own does not (a foundation's `level`, garden things, saved views, `[x, y, z]` points of `grid` and `car`). A stair's default rise follows its floor's ceiling height plus 0.2 m; a stair with its own `rise` keeps it. An outer wall's façade reaches the level of the floor above across a gap of up to 0.5 m (the floor structure); over a wider gap it stops at the floor's ceiling height, leaving the gap visible from outside until the floors are moved (the editor offers that as soon as a height change makes such a gap). A wall's `top` still says how high its own façade goes. "Above" is the next floor over this one in plan, else, at a split level, the next one up in the building.


**A low wall** (#888) is an inner wall with `height`, metres above the floor, at least 0.1: a half wall beside a stair, a screen in a kitchen. Without it, or with one at the ceiling or above, the wall goes up to the ceiling; it keeps its height when the ceiling height changes. An outer wall takes none: `wall.set` refuses it and a file's is ignored with a warning. A door, a window or a shaped hole must fit under its top, else it is refused with the reason; a plain passage goes through it. It is built with its own top everywhere (3D, twin.json, IFC, sections, elevations, painted area with the top itself, sun and light, sound and radio passing over it), a person walks round it and sees over it, and a motion sensor or camera sees over one up to 1.25 m. In the plan a wall no higher than the floor's `cut` is seen from above, so it is drawn light with a thin outline; a higher one is cut and filled like any wall. DXF has it on the layer `WALLS-LOW`. **Rooms:** a low wall bounds a room and its footprint is left out of the room's area just as a full wall's is, so making a wall low changes no room and no area; one that stands free at one end closes nothing. Set it with `wall.set {wall, height}` (null: full height), `wall.add {..., height}`, or Height in the wall's properties, also for several walls at once; a selected low wall's top can be dragged in 3D (#908). A wall split, copied, mirrored or trimmed keeps its height. For a low mass that is not a straight wall, use a block.

**A detached building** (a garage, a shed) is one or more floors with `building: <name>`. They are ordinary floors (walls, openings, rooms, roofs with `floor: <its id>`, the editor's tools), but they stack only among themselves: the house is the floors without a `building`, and the house's base floor, top floor (a roof's default), footprint and the next floor up are found among those. Its lowest floor gets a façade (from the garden's level up) and a plinth, and is cut out of lawns; the site plan draws it. Put it at the end of `floors`, with `z` its floor's level (the garden's, `site.grade`, for a garage on the ground).

**Corner boards (#885)** (Swedish *knutbrädor*) cover the corners of a panelled façade. `corner_boards:` stands on the house (top level), on a floor, or on an outer wall; the nearest one counts. It is `{material, width}` (`white` and 0.12 m when left out, width 0.05 to 0.4 m), `true` for those usual ones, or `false` for none. Without the key anywhere no house has any.

- *Which façades.* The house's setting counts only where the façade is of boards (`boards`, `boards_black`, `panel_white`, `timber`, decking, or a material of the house's own that is `like` one, has its `pattern` or is of `kind: cladding` or `wood`), so a rendered or brick part stays without. A floor's own setting counts whatever the floor's façade is, but on a wall with another façade of its own only when that is of boards; a wall's own always counts. Where only one of a corner's walls has them, only that side gets its board.
- *Where.* An outer corner has two boards, one on each wall, that meet at the edge at any angle; the width is measured from the edge. An inner corner has one batten of 4.5 cm when both walls have boards: the panel ends there and needs a cover, and two full boards facing each other in a nook would look like a door frame. Each floor has its piece from the plinth (or `facade_from`) to the façade's top, so they stand in one line up to the eaves, and on up to a gable's slope.
- *Left out.* On curved walls (the straight wall beside one has its own), where walls turn less than 20°, and as high as a wing, another building or a porch roof stands against the corner; over it they go on. Beside a window or door nearer the corner than the board is wide, the board is narrower there.

They are worked out from the walls on every build, so they follow when one moves. They are drawn in 3D and on the facade drawings (whose overall width stays the façade's), are IFC coverings, and are counted by the metre in `quantities`. Set them with `house.set`, `floor.set` or `wall.set` (`corner_boards`, null to inherit); a new floor copies the floor it is added to.

**Several houses on the plot (#746).** `building.from-shed {item, name, doors}` makes a building of a shed (`type: shed` in `site.outdoor`), or of a `type: box` at least 1.75 m high: outer walls with the same outer size, one floor at the level the thing stood on (the ground at its middle), one room, the wall and roof materials it was drawn with, a shed's gable roof (pitch 32.6°, overhang 0.25 m, no gutters) or a flat roof over a box, and a `buildings:` entry for its angle. The garden thing is removed; nothing else changes. `doors: true` adds the door and window a shed is drawn with; without it there is none and the level stays. They go on its front (+y as the shed is drawn) when the ground leaves a door there clear, else on a clear side; when every side is covered the floor is raised to the clearest one. `side` (`front`, `back`, `left`, `right`) chooses the side and `raise: true` lifts the floor until the door there is clear; with a named side and no `raise` the door may be covered, and `check` says so. A shed's white corner boards come along as the floor's `corner_boards: {material: white, width: 0.1}`.

**A shed from scratch (#861).** The Building tool's **Shed** places a one-room building of 2.6 × 2.0 m, walls 2.1 m, a gable roof and a door on its side towards +y (before the turn), with the ordinary `building.add`, `roof.add` and `opening.add` (and `building.place` when turned) as one undo step. Placed `shed` items are not changed; see `building.from-shed` above.

**Houses being tried (#748).** A design (`<house>.alts/<name>.yaml` with `building:`) may be of a building the house file does not have: a spot, where today's state is "nothing here" and each design is one house to try. It is made with `building.import` and saved as `text`, the house with that building on it. The house file does not change until one is chosen, and the designs add no key to the house or to the alternative file, so an older Home Studio opens the house as before and lists these as designs of a building that is not in the house. Choosing one is an ordinary adoption of the design; the editor can add the spot's name to `site.limits[].buildings` in the same step. A spot that no limit names is checked in the editor as if every limit named it.

A building that is removed from the house (or whose only floor is deleted) leaves its designs as such a spot, where each is shown whole again.

**My houses (#748).** A house saved to try again is `<config>/houses/<id>.json`: `{name, made, text}`, `text` a house file holding that one building as its main house, at [0, 0] with its ground floor at 0. Kept on this computer only (`HOME_STUDIO_CONFIG` moves the folder), never in a house file.

**A building at an angle (#603).** A detached building may have an entry in `buildings:` that says where it stands:

```yaml
buildings:
  - {name: Cottage, at: [14.2, -6.5], rot: 336}
```

Its floors, and the roofs on them, are then written in the building's own metres, straight along x and y, and the entry puts them on the site: `at` is where the building's own `[0, 0]` is, `rot` turns it counter-clockwise (degrees). `z` is the site's as always. `building.place {building, rot, at}` writes the entry; `rot` alone turns the building about the middle of its footprint and works out `at`. `building.move`, `building.copy` and `building.turn` change only the entry of a building that has one; `building.set` renames it and `building.delete` removes it. A floor cannot be moved in or out of such a building, since its numbers would mean another place. A house without `buildings:` is read as before. In the editor its floors are drawn square to the screen, with a needle to north; on the site plan it is turned with the round handle (steps of 15 degrees, free with Alt) or a typed angle.

**A building's own foundation (#640).** The same entry may carry `foundation:`, with the keys of the house's (`type: slab | stepped | walkout | piers | raised`, `level`, `axis`, `steps`, `spacing`, `crawl`, `sill`, `slab`, `wall`; docs/agent-guide.md, Foundation strategies). `at` and `rot` may be left out:

```yaml
buildings:
  - name: Garage
    foundation: {type: raised, crawl: 0.5}
```

It is measured under that building's lowest floor, at its place and angle. `level` is an absolute height; `axis` and `steps[].at` are in the coordinates its floors are written in, so `building.move`, `copy`, `settle` and `import` move `level` and `steps` along (a building with steps is turned by giving it a place, its numbers unchanged). `building.delete`, and taking the building's last floor away, remove it. Importing a whole house brings that house's `foundation:` as the new building's. Set it with `foundation.set {building, ...}`. A building without one is as before: the house's `foundation:` is the house's (the check for floating floors and the run-off still go by it there).

An entry's `at` and `rot` are what give a building coordinates of its own; an entry with only a `foundation:` does not.

Everything follows the entry: setbacks, planting, run-off, sun hours, `query` and `find`, sections, IFC and the drawings. A drawing (or DXF) of one of its floors is square to the paper, with the north arrow turned; a point given with `--floor` is in that floor's own coordinates.

A floor can override any of the `defaults` (`wall`, `outer_wall`, `sill`, `head`, `door_height`, `cut`, `height`). Floors below ground (`z` < 0) get no façade unless you ask for one.

### Floor build-up

A floor's build-up is the layers it is built of, listed **top-down**: `buildup: [{name, thickness, material}]`. The first layer's top is the floor's level and each next layer lies under the last. `thickness` is metres or a length (`"5 cm"`, `"50 mm"`); `material` is a material id or `#rrggbb` (default `concrete`).

```yaml
  - id: upper
    z: 2.8
    buildup:
      - {name: Oak parquet, thickness: 0.015, material: oak}
      - {name: Screed, thickness: 0.05}
      - {name: Insulation, thickness: 0.035, material: insulation}
      - {name: Concrete slab, thickness: 0.2}
    buildup_zones:                       # renovated parts: over the floor's and the rooms' build-ups
      - {name: Renovated corner, rect: [0, 0, 2, 2], buildup: [...]}
    rooms:
      - {key: bath, rects: [[5, 0, 8, 6]], buildup: [...]}   # a room's own, over the floor's
```

- A floor's `buildup` covers its rooms and its base slab. A room's `buildup` is used under that room instead (`null`: the floor's again). A zone (`rect`, or `points` for a convex outline) is used for whatever floor lies inside it, over both. Stairwell openings stay open.
- **Checked, never fitted.** The layers should fill the slab the house already has: from the ceiling of the floor below (its `z` + `height`) up to this floor's `z`. When a build-up's total is more than 5 mm off, `check` and the build give a warning naming it and both thicknesses. Levels are not changed. The lowest floor has nothing to check against.
- The builder makes one part per layer, named `Build-up <floor, room or zone>: <layer>`, with extras `role: floor_layer`, `layer` (0 is the top), `layers`, `buildup` (`floor`, `room:<key>` or `zone:<n>`), `layer_name` and `thickness`. The room floors are built as before; the viewer hides the layers until it shows the build-up lifted apart (docs/viewer-contract.md). twin.json and building.json list them per floor. In IFC each build-up's slab carries an IfcMaterialLayerSet (a room's or zone's is a slab of its own).
- Commands: `floor.set` takes `buildup` and `buildup_zones`, `room.set` takes `buildup` (the whole list; `null` removes it). Properties shows a floor's and a room's layers as a small editable list with the total.
- Without any build-up, the build is byte for byte what it was.

### Heat loss

`home-studio heatloss <house>` estimates each heated room's heat loss at a design temperature difference (#591): transmission through every element that faces the outside, the ground or an unheated room (area × U × ΔT), plus ventilation (air changes/h × volume × 0.33 W/m³K). Everything is optional: without it every U-value is a default, flagged as assumed.

```yaml
heat:
  outdoor: -18          # the design outdoor temperature, °C (default -18, southern Sweden)
  indoor: 21            # every heated room, °C (default 21)
  ach: 0.5              # air changes per hour (default 0.5)
  ground_factor: 0.5    # the share of ΔT across a floor or wall against the ground (default 0.5)
  unheated_factor: 0.5  # the share of ΔT into an unheated room (default 0.5)
  lambda: {hemp_batts: 0.04}          # λ, W/(m·K), by material id, over the built-in table
  constructions:                      # named {u} or {layers}; these names are also the defaults for their kind:
    outer_wall: {u: 0.25}             #   outer_wall, inner_wall, roof, ground_floor, floor, window, door
    roof: {u: 0.15}
    window: {u: 1.2}
    timber_frame:
      layers:                         # outside in
        - {name: Render, thickness: 0.02, material: render}
        - {name: Insulation, thickness: "170 mm", material: mineral_wool}
        - {name: Board, thickness: 0.013, material: gypsum}
  rooms:                              # by floor/key or key
    living: {indoor: 22}
    store: {heated: false}
floors:
  - id: ground
    u: 0.2                            # its floor slab, where it lies on the ground or over unheated space; else from buildup
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, construction: timber_frame,
         openings: [{type: window, offset: 1, width: 1.5, u: 0.9}]}
      - {from: [8, 0], to: [8, 6], outer: true, layers: [{name: Brick, thickness: 0.25, material: brick}]}
  - id: roof
    kind: roof
    roofs: [{name: Main, type: gable, u: 0.13}]
```

- **U-values**, in this order: the element's own `u` (W/m²K); its own `layers` (a wall outside in, a roof top-down; the same `{name, thickness, material}` as a build-up, with an optional `lambda`); its `construction` (a name in `heat.constructions`); for a floor its `buildup`; the kind's entry in `heat.constructions`; else a default (outer wall 0.3, inner wall 1.0, roof 0.2, ground floor 0.3, floor 0.3, window 1.6, door 1.5), marked assumed. Walls, roofs and floors take all three keys; windows and doors take `u` or `construction`.
- **From layers**: U = 1 / (Rsi + Σ thickness/λ + Rse), with the surface resistances of EN ISO 6946 (a wall 0.13 + 0.04, a roof 0.10 + 0.04, a floor 0.17, on the ground nothing outside; unheated rooms: an inside film on both sides). λ is the layer's `lambda`, `heat.lambda` for its material, the built-in table (common materials in English and Swedish, matched on the material id, its words, its catalogue name, or the layer's name when its material is the default concrete), else 0.5, marked assumed. A layer of `air` is still air (R 0.18); `ventilated` adds nothing.
- **Surfaces**, per heated room: its edges on outer walls with nothing beyond (the part below `site.grade`: against the ground), and on walls with an unheated room beyond; each window and door on the room's side of its wall, taken off that wall (the glass of a door's side lights counts as window, with the `window` U-value of `heat.constructions` or the default; their posts and a transom count with the door); over it the roof (or a cold attic: whatever has no heated room above; under a sloped ceiling the slope's area); under it the ground (the lowest floor), an unheated room or space under the floor below, or outside air (a floor over a carport). A stairwell or void shares the room above's air. Heights follow a sloped ceiling.
- **A neighbour above**: on a floor with `above: closed` (a flat under someone else's flat) the ceiling that would be a roof or cold attic borders a heated neighbour and is counted as no loss. The output says so: the text lists it per room as `ceiling to a heated neighbour` with 0 W and adds a sentence under the total; `--json` has `rooms[].neighbourCeiling` (m²) and `neighbourCeiling: {area, note}`. Rooms of your own on a floor above, heated or not, count as before, and so do walls, windows and the floor. `above: closed` assumes nothing for what lies below.
- **A neighbour below**: on the lowest floor of a building with `below: closed` (a flat over someone else's flat) the floor that would be on the ground borders a heated neighbour and is counted as no loss. The text lists `floor to a heated neighbour` with 0 W per room and a sentence under the total; `--json` has `rooms[].neighbourFloor` (m²) and `neighbourFloor: {area, note}`. Without either key the numbers are as before.
- **Unheated rooms**: `heat.rooms.<room>.heated: false`; a room named garage, carport or shed (förråd, vedbod, uthus) is assumed unheated unless it says `heated: true`.
- **Left out on purpose**: thermal bridges, roof windows and dormer fronts apart from the slope, sloping ground, solar and internal gains.
- **In the editor**: Studies ▸ Heat loss per room.
- **The command**: `heatloss <house> [--room R] [--outdoor T] [--indoor T] [--ach N] [--history f.json] [--json]` prints W, W/m² and each element's share per room, the whole house's W, W/m² and W/K, and what was assumed. `--outdoor 0F` takes °F; `--display-units ft` shows °F and W/ft². `--history` compares with a JSON file of samples `[{t, outdoor, rooms: {room or temperature sensor: °C}, power?}]` (`power`: the heating's W): the modelled loss for those temperatures and, with power, measured ÷ modelled energy and a least-squares fit (slope, r²). It reads the file only and never contacts Home Assistant.

### Radio coverage

`home-studio coverage <house> --tech wifi|wifi24|wifi5|wifi6e|zigbee|thread|radio` estimates Wi-Fi, Zigbee and Thread signal through walls (#589); in the editor it is Studies ▸ Wi-Fi, Zigbee and Thread reach. Everything is optional: without it each wall gets a default by inner/outer, marked assumed.

The links as the devices report them, from a saved Zigbee map, are never in this file: `home-studio mesh` keeps them beside it, in `<house>.mesh.json` (#968, docs/agent-guide.md).

```yaml
radio:
  exponent: 2.2                     # path-loss exponent beyond 1 m (default 2.2; walls and slabs are counted on top)
  height: 1.0                       # m above each floor where the grid is sampled (default 1)
  tx: {zigbee: 10}                  # default transmit power, dBm, per technology (Wi-Fi 20, Zigbee/Thread 8)
  weak: {wifi: -70, mesh: -85}      # dBm under which a cell or mesh link is weak (Wi-Fi -67, mesh -85); or per technology
  offset: {zigbee: -6}              # calibration added to every modelled level (coverage --measured suggests it)
  materials:                        # over the built-in table; dB at 2.4 GHz, or per band, ref: thickness the figures are for
    drywall: {wifi24: 3, wifi5: 4, wifi6e: 5}
    hempcrete: 6                    # a new class: 2.4 GHz figure, 5/6 GHz scaled ×1.5/×1.75
floors:
  - id: ground
    radio: concrete_floor           # this floor's slab (between it and the floor below)
    walls:
      - {from: [10, 0], to: [10, 8], radio: concrete}   # or a number (dB at 2.4 GHz) or {wifi24, wifi5, wifi6e}
    devices:
      - {id: ap, type: box, kind: access_point, at: [3, 4], z: 2.4}             # Wi-Fi 2.4 and 5 GHz
      - {id: zc, type: box, kind: coordinator, at: [5, 4]}                      # Zigbee coordinator
      - {id: br, type: box, kind: border_router, at: [2, 2]}                    # Thread border router
      - {id: plug, type: box, entity: switch.plug, radio: {tech: zigbee}, at: [8, 2]}          # mains: a router
      - {id: door, type: box, entity: binary_sensor.door, radio: {tech: zigbee}, at: [7, 0.3]} # battery: an end device
      - {id: mesh, type: box, radio: [{tech: wifi6e, role: ap, tx_dbm: 23}, {tech: thread, role: border_router}], at: [9, 6]}
```

- **Radios**: devices of `kind: access_point` or `router` (Wi-Fi 2.4 + 5 GHz access point), `coordinator` (Zigbee), `border_router` (Thread), or any device (also in `site.outdoor`) with `radio: {tech, tx_dbm, role, power}` or a list of them. `tech`: wifi24, wifi5, wifi6e, zigbee, thread. `role`: Wi-Fi ap or client; Zigbee coordinator, router, end_device; Thread border_router, router, end_device. Without a role a Wi-Fi radio is a client and a Zigbee/Thread one routes on `power: mains` and is an end device on `battery`; without `power`, an entity of binary_sensor, sensor, button, event or device_tracker is taken as battery, anything else as mains (marked assumed). Height: its `z` above the floor, else 2.2 m for an access point and 1 m for the rest. Set with `device.add`/`device.set` (`radio`, the kinds).
- **Walls**: the wall's own `radio:`; else the strongest class among its `layers` (or its `construction`'s, or `heat.constructions.outer_wall`/`inner_wall`), matched on the layer's name or material (English and Swedish words: concrete/betong, brick/tegel, lättbetong, stone, gypsum/gips, steel/plåt, glass ...); else words in its construction name, façade (outer walls) or material; else `exterior` (outer, 7 dB at 2.4 GHz) or `drywall` (inner, 3 dB). Masonry classes scale with thickness (×0.5 to ×2 of `ref`). Built-in classes (2.4 / 5 / 6 GHz dB): drywall 3/4/5, wood 4/6/7, exterior 7/11/13, aerated_concrete 6/9/11 (20 cm), brick 8/12/14 (25 cm), concrete 13/20/24 (20 cm), stone 15/22/26 (30 cm), glass 2/3/4, low_e_glass 12/18/22, metal 25/32/35, door 3/4/5, open 0, timber_floor 10/14/17, concrete_floor 20/28/32 (20 cm).
- **Openings**: where the straight line crosses a wall within an opening and between its sill and head, the opening's class counts instead: a window `glass`, a door `door` (taken as closed), an open passage nothing. Override the figures under `radio.materials`.
- **Slabs**: a floor's own `radio:`; else `concrete_floor` when its build-up has concrete (or brick, stone), else `timber_floor`. A line between floors counts every slab of its building it passes and, in each storey, that storey's walls.
- None of this goes into the Home Assistant export.

### Underlay (plan image)

```yaml
  - id: ground
    underlay: {image: references/plan.png, at: [5.2, 3.9], width: 12.4, rot: -0.8, opacity: 0.5, locked: true}
```

A scan or picture of a drawing, shown under the plan in the editor so walls can be traced over it. It is a drafting aid: the built model (GLB, twin.json, IFC) and exported drawings are the same with and without it.

| Key | |
|---|---|
| `image` | PNG, JPEG or WebP, a path relative to the house file and inside its folder (no `..`, no URLs). Required. Or `map:esri/<z>/<x0>/<y0>/<x1>/<y1>`: an aerial photo from Esri that is fetched again each time it is shown and never stored (Web Mercator pixels at zoom z; see below). |
| `at` | `[x, y]` of the image's centre, metres. Default `[0, 0]`. |
| `width` | The image's width in metres; the height follows its pixels. Required. |
| `rot` | Degrees counter-clockwise. Default 0. |
| `opacity` | 0.05 to 1. Default 0.5. |
| `locked` | `true`: the editor does not move or recalibrate it. |
| `source` | Where the picture came from, when it was made from a PDF page: `references/plan.pdf#page=2`, or only the file's name when the PDF itself is not kept. A relative path or name ending `.pdf`, under the same rules as `image`. Information only: the house needs only `image`. |
| `credit` | Who made the picture, drawn in its corner: a map's attribution, written by **From map**. Goes when another image is set. |
| `crop` | `[left, top, right, bottom]`: the fraction of the picture cut from each edge, for example `[0.1, 0, 0.25, 0]`. At least 5 % stays across and down. `at` and `width` still mean the whole picture, so cropping never moves the calibration. Not written when nothing is cut. |

In the editor: Plan view, More → Underlay. **Crop** drags the edges and corners (**Whole picture** undoes it). **Line up with another floor** takes two points on this floor's picture and then the same two points on the floor below or above, and sets position and rotation, and the scale too when **Keep scale** is unticked. The other floor's picture and walls can be shown faintly underneath; which reference pictures show is not saved. Fit frames the pictures that show. A missing file keeps its calibration; put it back to see it again. Commands: `underlay.set` and `underlay.remove`. Project archives (`.hstudio`) carry the image. Save As into another folder offers to copy it there. Where the house's folder cannot be written (a new house, an opened file, the online demo), the picture, like a model of your own, is held by the page and kept with the browser's unsaved draft: restoring the draft brings it back, and Save as project, a project archive and Save take it along.

**From map…** (#693), on a building's ground floor, takes the plot and 10 m round it from a street map (OpenStreetMap), an aerial photo (Esri World Imagery) or, when the dev server has an account, Lantmäteriet's orthophoto, and places it already scaled (metres a pixel from the tile zoom and the latitude, about 0.1 to 0.3 m), turned so north on the picture is north on the plan (`rot` = `site.geo.north_deg`) and placed so `site.geo`'s anchor lies on its latitude and longitude; it is locked. It needs `site.geo` (House settings ▸ Place on map; without it the entry says so and goes there). Before the first tile, the same note as Live's map says what the service learns. The street map and the orthophoto are stored like any underlay image (`references/map-openstreetmap.png`, `references/map-lantmateriet.jpg`); Esri's terms allow no stored copy, so an Esri underlay keeps only its `map:esri/…` address and is fetched again when the house is shown. Refused while a building design is shown. See [map sources](map-sources.md). On the command line `geo <house> fetch-photo` places Lantmäteriet's aerial photo the same way, already turned to the plan's axes (`rot` 0).

**Trace walls** (#590) finds the walls in the picture and shows them over it: click one, or untick its row, to leave it out, then **Add** puts the kept ones in as one undo step, marked guessed. It works on the kept part of the picture (after the crop) on this computer, without any service. Solid walls and walls drawn with two lines are found when they stand mostly square to each other; the whole drawing may be turned. Slanting and curved walls, walls drawn as one line and pale fills without an outline are not found. Doubtful ones (standing apart from the rest, like furniture or dimension lines) are shown unticked. Sizes are read finer than a pixel and never rounded to a nicer number. Everything is measured by the picture's scale, so the tool asks whether that is right unless the picture is locked or its scale was set just before. Walls in the house are never changed or doubled. A wall with the outside on one side is added as an outer wall (#678) and says so in the list; one toward an area that is not closed, or at the picture's edge, is not, and a line under the list says how many to check. Doors, windows and passages (#612): where a gap between two walls in line shows a swing arc, sliding leaves, lines across it, or is simply a door wide, the two are suggested as one wall with that opening, listed under it with a word for how sure it is. Leave one out (the wall is then whole) or make it a door, a window or a plain opening, in the list or by clicking it on the plan; leaving a wall out leaves out its openings. A door gets its hinge side and swing only when an arc shows them; two arcs meeting make it a `double` door and two leaves side by side a `patio` door (in a wall 20 cm or thicker) or a `bypass` one; sill and height are the house's usual ones. A gap that shows something else, is too wide, or would not pass the house's checks stays a gap: draw a wall across it, then place the opening in it. On the command line: `capture house.yaml trace` (PNG only; docs/agent-guide.md).

**PDF pages.** **Add image…** also takes a PDF (at most 50 MB and 200 pages; not password protected). With several pages you choose one from thumbnails. The page is drawn in the browser at 200 dpi (longest side at most 4096 px, white background, the page's rotation applied) and saved as a PNG under `references/`, so reopening the house needs only the picture. Where the house's folder can be written the PDF is kept there too (and goes into project archives); then **Choose another page** works later, and a page of the same paper size keeps position, scale and rotation. The editor never guesses a scale: set it from a known distance, or say what the page was **Drawn at** (1:50, 1:100 …), which sets `width` from the paper size. The PDF's scripts are never run and nothing it links to is fetched. The reader, Mozilla pdf.js, is loaded only when a PDF is opened, from the editor's own files.

### Plan dimensions

Each floor can store editor annotations in `plan_dimensions`.

```yaml
plan_dimensions:
  - {a: [0, 0], b: [4, 0], offset: 0.6}
```

The endpoints are distinct fixed coordinates in metres. The signed perpendicular offset is positive to the left when facing from `a` toward `b`. Moving a wall leaves these points in place. The editor saves the annotations with the house and omits them from the physical model and twin.

Choose **Dimension**, click the endpoints and click again to place the line. Drag the line to adjust its offset, or select it with Dimension and press Delete. In the drawn plan the **Select** tool picks it too, where no object is under the pointer (#920): the bar shows its length and offset, drag the line or type the offset, **Delete** removes it. Its ends are fixed points, so the length is not typed: a dimension that should change the house is a saved one (below). **Measure** remains temporary. When both clicks land on something a saved dimension can name (below), the tool saves a linked dimension instead, and `plan_dimensions` is left alone.

### Saved dimensions (associative)

A floor's `dimensions:` block (the automatic plan dimensions' `hide`, `adjust` and `chains`, #229) also holds `linked`: saved dimensions whose ends name walls, openings and rooms by their durable ids, so they re-measure when the geometry moves (#227).

```yaml
dimensions:
  linked:
    - {id: d1, a: {wall: w-front, end: start, face: outer}, b: {opening: o-win, edge: start}, offset: -0.6}
    - {id: d2, a: {room: hall, side: w}, b: {room: hall, side: e}, offset: 0.4, text: clear width}
```

| Reference | |
|---|---|
| `{wall, end: start\|end}` | the wall's end, past its half-thickness run-on, on its centre line; with `face` on that face. A point. |
| `{wall, face}` | a face: `n`, `s`, `e`, `w`, `left`/`right` of from→to, or `outer`/`inner` (its `out`, else away from the floor's middle). A line. |
| `{opening, edge: start\|end\|centre}` | an opening's edge on its wall's centre line (`start`: nearer the wall's `from`). A point. |
| `{room, side: n\|s\|e\|w}` | a side of the room's extent (its key or id). A line. |

The figure is the distance between the ends along the first line's normal, else along the first point's wall. `offset` (metres) places the line to the left of a→b; `text` is written instead of the figure. A dimension whose wall, opening or room is gone (or whose id is on two entries) is **broken**: it stays in the file, `home-studio dimensions <house>` lists it with why, and the drawing shows it dashed in red with "?" from the end that still resolves. It is never moved onto something else or dropped; fix it with `dimension.set` or remove it. Undo of the deleting edit brings it back. A generated opening chain of a wall whose openings a saved dimension measures, and a generated chain with a saved one's exact span, are not drawn again (`dims.dropped`: `linked:<id>`).

Ops: `dimension.add {a, b, offset (default 0.5), text, id}` (walls and openings by place, alias or id; the op gives them durable ids and saves those; rooms by key; the id defaults to d1, d2 ...; unique in the house), `dimension.set {id, a, b, offset, text}` (`text: null` removes it), `dimension.remove {id}`.

### Walls

A wall is its centre line. It runs on by half its thickness at both ends, so corners close (`extend: false` stops that).

```yaml
walls:
  - from: [0, 0]
    to: [10, 0]
    outer: true                # an outer wall: thicker, gets the façade, shapes the footprint
    thickness: 0.3             # optional
    material: wall             # optional (inside colour)
    id: chimney                # optional: a stable name; commands take it wherever they take a wall like ground.walls[3] (and chimney.openings[0] for an opening). Unique in the house, a letter then letters, digits, _ or -; wall.add id, wall.set id (null removes)
    facade: render             # optional: this wall's own façade material
    corner_boards: false       # optional, outer walls: the boards at this wall's ends, over its floor's: {material, width}, true or false
    finish: {n: "#c8d6e5", s: wall_tiles}   # optional: each face's colour or material, by side (n/s/e/w, or left/right seen from `from`)
    plinth: "#3d4147"          # optional, outer walls: its plinth (the façade below the floor, down to the garden); the material `plinth` by default
    top: 2.45                  # optional: an outer wall's top (a bay under its own lower roof), instead of up to the next floor
    height: 1.1                # optional, an inner wall only: a low wall, this high above the floor (#888), instead of up to the ceiling
    out: s                     # optional: which side is outside
    bulge: 0.6                 # optional: a curved wall, its middle 0.6 m to the left of from→to (see Curved walls)
    openings:
      - {type: window, offset: 1.0, width: 1.8}
      - {type: window, offset: 6.0, width: 0.8, sill: 1.3, head: 2.0}
      - {type: door, offset: 3.8, width: 0.9, door: {name: Terrace door, entity: binary_sensor.terrace_door, hinge: start, opens: s}}
      - {type: open, offset: 7.5, width: 1.6}
  - [6, 0, 6, 4.6]             # short form: from x, y to x, y
```

`offset` is measured along the wall from its `from` point to the opening's near edge, so moving a wall's ends keeps its openings where they are on the wall. An opening that runs off its wall's ends (free editing, #914: the wall was moved or shortened under it) still loads: it is built where it fits nearest, at the wall's end (as wide as the wall when it is wider; a polygon wider than its wall does not load), the file keeps its own `offset`, and the design rule `opening-host` names it. One placed with less than 10 cm of wall to another wall, its wall's end or the next opening is made too and `opening-clearance` names it (#938); two openings that touch are not listed.

**Finish bands.** A face's finish can also be a list: its own material (a plain entry; optional) and bands over it. A band is `{material, z: [from, to], offset, width}`: heights above the floor (default: the whole height) and, like an opening, metres along the wall from its `from` point (default: the whole length; `offset` alone runs to the wall's end, `width` alone from its start, past an extended end too). The Paint tool writes such full-height bands when it paints one segment of a face: the part bounded by wall junctions and floor-to-ceiling openings. Later bands lie over earlier ones. In the editor a wall's Properties list each face's bands under **Tiles and bands** (material, From height, To height, From the start, Width, Remove band) with **Add a band** for each face (tiles from 0.9 to 1.5 m at first); `wall.set finish` takes such a list, the plain material included.

```yaml
finish:
  n: ["#8fae9c", {material: wall_tiles, z: [0.91, 1.5], offset: 1.0, width: 2.0}]   # tiles over paint
  w: ["#c9a27e", {material: wall_tiles, z: [0, 1.2]}, {material: "#7a4a3a", offset: 2.0, width: 0.6}]
  s: [{material: boards, z: [1.6, 2.7]}]       # on an outer wall's outside: over the façade
```

The wall's faces are cut at the bands' edges, so each band is the wall's own faces in its material. A band that crosses the cut at `cut` (1.25 m) is split with the wall: below the cut in the wall's object below it, above the cut in the wall's own upper part. On a wall at an angle the sides are `left` and `right`.

In `building.json` a wall's `ops` are its openings `[a, b, kind]`; `op_heights` beside them has `[bottom, top]` in metres above the floor for each one with heights of its own (null: the floor's usual ones; left out when none has any). The window elements of `twin.json` and the IFC file use them.

The exports carry the bands too: each wall in `building.json` and in `twin.json`'s `walls` has `bands: {side: [{material, z0, z1, a, b}]}` (side `n`/`s`/`e`/`w`, an angled wall `left`/`right`; `a`/`b` metres along the wall, missing ones mean the whole length; `z0`/`z1` heights above the floor), next to the unchanged `finish` strings. A wall without bands has no `bands` key.

**A wall's finish is a property of the wall, never a part of its own.** `finish` gives each face its own colour or material (on an outer wall's outside, the façade's face); the wall's colour (`material`), its façade (`facade`), its plinth (`plinth`), and the skirting boards, door and window casings and door linings the builder adds are built into the wall's own objects. Moving or removing the wall takes all of it along, and nothing in the house file lists a finish apart from its wall.

A window with `frame: false` is only the hole: for a window whose frame and glass come from a model.

**Door and window styles** (#357). `style:` on a door or window names an entry of the openings library: how its leaf or window is built, while `offset`, `width`, `sill` and `head` stay where and how big it is. Doors: `flush` (a plain leaf with a handle), `half-glass` (a panel below, glass above), `full-glass`, `panel` (three raised panels). Windows: `fixed` (glass straight in the frame), `casement` (a sash in the frame), `two-pane` (two sashes either side of a mullion). Glass is the house's `glass`; the handle sits on the free edge. A door's style replaces its `glass` strip. Not for open passages or shaped windows. Also `glass-strip` (a flush leaf with a narrow vertical glass strip), `transom-door` (a half-glass leaf under a fixed light) and the window `transom` (panes under a bar and a fixed light). **Garage doors** (#527), meant for doors 2 m wide or more: `sectional` (four horizontal sections with a groove between them and a finer line across each, a grip low in the middle), `sectional-windows` (the same with a row of four lites in the top section) and `up-and-over` (one panel with vertical ribs 12 cm apart, a grip at hand height). Grooves and ribs are a darker shade of the door's material and recessed panels a touch darker, so they read without shadows. Set it with `opening.set {opening, style}` (`null` removes it) or `opening.add {..., style}`. **House styles:** a top-level `opening_styles:` map of your own, `id: {like: <style id>, ...overrides}` or `{kind: door|window, ...fields}` (door: `stile`, `rail`, `bottom`, `bands`, `handle`, `strip: {at, width, bottom, top}`, `transom: {height, bar}`, `overhead: {sections, windows, ribs}` (a garage door: 1 to 8 sections, 0 to 8 lites in the top section, ribs 0 or 0.05 to 1 m apart; its keys override the base's one by one, e.g. `{like: sectional, overhead: {windows: 3}}`; no `bands` or `strip` with it); window: `frame`, `depth`, `cols`, `rows`, `mullion`, `sash`, `transom`; `null` drops a `strip`, `transom` or `overhead`). The house's id wins over a built-in one; an unknown `like`, a bad value or a cycle is refused with its place (`opening_styles.front.like: ...`). **Frames and trims** (#222) are style keys too, for doors and windows alike: `frame_material` (a window's frame, a door's lining; default the house's `frame`, a door's `trim`), `casing: {width, inside, outside, material}` (the casings round the hole on the wall's faces: 6 cm in `trim` by default; `inside: false` drops them on the room faces, `outside: false` on an outer wall's outside face; `casing: false` none at all); a door's `frame` and `depth` (its lining: 2 cm wide, through the wall's whole thickness by default) and `threshold: {height, depth, material}` (2 cm high, the wall's thickness, oak; none unless given); a window's `sill_board: {depth, overhang, material}` (35 cm across the wall, centred on it, 3 cm past the hole's sides, in the frame's material; `false`: none). The key is `sill_board`, not `sill`, because an opening's `sill` is its height. Their keys override the base style's one by one (`{like: stone_sill, casing: {width: 0.12}}`); `null` puts the default back. The plan draws a style's sill board and threshold as thin outlines. Without these keys an opening builds exactly as before. **A style of an opening's own:** `style: {like: <style>, ...keys}` (or `{kind: door|window, ...fields}`) on one door or window, with the keys of an `opening_styles` entry, resolved the same way over the house's styles; a problem names the opening and the key (`ground, wall 1, opening 3: style.like: unknown style "x"`). A file without `style` or `opening_styles` builds exactly as before. Ops `opening_style.add`, `.set`, `.rename` and `.delete` change them (see Components). See docs/design/openings-library.md.

**Panes, glazing bars, side lights and folding doors** (#883). Windows: `three-pane` (three sashes) and `glazing-bars` (one sash with bars, 2 squares across and 3 up). `bars: {cols, rows, width}` splits the glass of every pane into squares (1 to 8 each way, bars 2.5 cm wide), on a window of any style: `{like: two-pane, bars: {cols: 2, rows: 3}}`; a pane too small for them gets fewer. Doors: `side-light` (a plain leaf with a fixed light from floor to head at the handle's side) and `side_light: {side: hinge|handle|both, width, bar}` on any style of a hinged, double or folding door (35 cm wide with a 5 cm post by default; not with `slide` or `overhead`). **The opening keeps its width and the leaf narrows.** At least 0.80 m must be left for the door; less is refused with the width the opening would need, and the editor asks before it makes the opening wider. The free width shown, and the one the walkways and design rules use, is the leaf's. `folding` is a door whose panels fold up at the hinge's jamb; `fold: 2|4|6` says how many (not with `leaves: 2`, `slide` or `overhead`), `opens` the side they fold out to. It has a plan symbol of its own, and with an `entity` it folds and unfolds as a sliding door slides. `null` drops `bars`, `side_light` or `fold` of the style it is `like`. In the editor: the pictures in Properties (glazing bars and side light go on and off on top of the look chosen), fields under them, **More about the look** for panes, sill board, threshold and casing, and the same fields for the house's own styles in House settings ▸ Components and styles. Elevations draw panes, bars, side lights and folding panels, and the opening schedule names them and gives the free width.

**Glass of its own** (#916). A style key `glass` (a material id or `#rrggbb`, for doors and windows alike) gives that opening's glass panes their material: a door's lites and strip, a window's panes, transoms and side lights, in the 3D model, the published view and the exports. Without it the panes are the house's `glass`, exactly as before. `frosted_glass` is built in (white, rough and 90 % opaque: what is behind it shows only as faint shapes): `style: {like: full-glass, glass: frosted_glass}` is a frosted glass door, or give a house style `glass: frosted_glass` for all that use it. `null` puts the house's glass back. A round, arched or otherwise shaped window takes no style, so it keeps the house's glass. Properties of a door or window has a Glass row (Clear, Frosted, Other with a material field), also found in Search ("frostat glas").


**Doors with two leaves and doors that slide** (#357) are door styles too: size and place stay the opening's own. `double`: two leaves hinged at the two jambs, meeting in the middle, both opening to the `opens` side; each is built like the style it is `like` (`style: {like: half-glass, leaves: 2}` for French doors; also `flush`, `panel`, `full-glass`). `sliding`: one leaf hanging from a track on the wall's face, beside the opening when open. `pocket`: one leaf sliding into the wall, a 9 cm grip left showing. `patio`: a glazed door with one fixed and one sliding panel inside the lining. `bypass`: two leaves that pass each other on two tracks; one of them moves. **Which way** is said with the door's own words, so no new key on the opening: `hinge` (`start` or `end`) is the jamb a sliding leaf, or a patio or bypass door's moving panel, slides towards, and `opens` is the side of the wall a sliding leaf runs on, or the side the moving panel is on (a pocket door has no use for it). The flips (`opening.set flip`, X and Shift+X) and mirroring therefore work unchanged. A sliding door does not use `swing` or `open`. A style of the house's own takes `leaves: 1|2` or `slide: surface|pocket|patio|bypass` (not both, and not with `overhead`). With an `entity` both leaves of a double door swing together and a sliding one slides. The plan draws two arcs for a double door and the sliding symbols for the others; clearance checks use the two half swings, and no swing for a sliding door. In the editor a door's Properties have an **Opens** row (On hinges, Slides along the wall, Slides into the wall, Two leaves sliding, Double door, Folds up; Search: "sliding door"). It sets the style, keeping the door's size, name, entity and own look, and a leaf that only fits the other way is turned there in the same step. Every way can always be chosen; what does not fit is advice under the row, with buttons that put it right (two leaves sliding past each other for a wide door with no wall to park on). A change that keeps an opening within the stretch of wall it had (style, flip, narrowing it, the narrower presets) is not refused for what was already tight there; a new conflict, growing past the old stretch, and narrowing below the least width still are.

Warnings (`health` and the opening's inspector, never a refusal): a double door under 1 m wide, a pocket door without as much wall beside it as the opening is wide or with another opening there, a sliding leaf without wall to park on.

**Shaped openings.** A window or an open hole (not a door) can have a `shape`: `round` (an ellipse filling its box), `hex` (a hexagon pointing along the wall), `arch` (a half ellipse on top, `rise` high; default half the width) or `polygon`. The box is `offset` to `offset + width` along the wall and `sill` to `head`. A polygon gives its outline as `points`, `[along, height]` (metres along the wall from the opening's `offset`, and above the floor), and takes its width, sill and head from them. The wall is built round the shape (split at the cut like the rest of the wall), and a window's frame and glass follow the outline; an arched window has a sill board, the others no casing.

```yaml
openings:
  - {type: window, shape: round, offset: 0.8, width: 0.9, sill: 1.1, head: 2.0}
  - {type: window, shape: hex, offset: 2.4, width: 1.0, sill: 0.5, head: 1.1}
  - {type: window, shape: arch, offset: 4.0, width: 1.2, sill: 0.6, head: 2.3}
  - {type: window, shape: polygon, offset: 6.0, points: [[0, 0.9], [1.2, 0.9], [1.2, 1.6], [0.6, 2.2], [0, 1.6]]}
  - {type: open, shape: arch, offset: 2.0, width: 1.2, sill: 0, head: 2.3, rise: 0.4}       # an arched passage
```

`opening.add` and `opening.set` take `shape` (`round`, `hex` or `arch`; `rect` or null for none) and an arch's `rise`; a polygon is written in the file.
`opening.add` and `opening.set` also take `shape: polygon` with `points` (`[along, height]`, at least three, inside the opening's width and height; the command's width, sill and head only bound the points and are not written), and any other shape or `null` removes the points.
In the editor a window's and a passage's Properties have a **Shape** row (#884): rectangular, arched (with the arch's height), round or six-sided, also for several selected at once in one undo step (Search: "round window"). A shaped window takes no `style` or `covering`: the editor asks before it takes them off, the ops refuse. A passage that gets a shape is given `sill: 0`, so it still stands on the floor; without the shape that is taken away again.

Commands, friction round B (#128):

- `wall.add` takes `extend`, `top`, `height`, `facade` and `out` as `wall.set` does. A `finish` on a chain is applied per segment: `n`/`s` are left out of north-south segments and `e`/`w` out of east-west ones (`left`/`right` apply everywhere), so one `finish: {n: ..., e: ...}` can colour a whole room's walls.
- `opening.add` takes `at: [x, y]` instead of `centre`/`from_start`/`from_end`: the point is projected onto the wall (refused over 0.5 m from it). A door's `hinge` may be a compass side, `n|s|e|w` (the wall end that lies that way: `n` the end with the smaller y, `e` the larger x), as well as `start|end`; it must suit the wall's axis.
- The 10 cm clear-wall rule beside a joining wall (a T-join, or a wall that ends on this one) stays. An `open` passage within 10 cm of the joining wall's face, or any opening exactly flush against it (no sliver of wall), is a warning; any other gap under 10 cm is an error, and an opening that overlaps the joining wall is always an error (`occupies this part of the wall`). Crossing walls and wall ends keep the plain 10 cm error.
- `room.add` with `from_click`: boundary points under 1 cm apart merge (a block that touches the wall leaves no room edge shorter than 1 mm), and walls standing free inside the space (a shaft or pillar) are ignored: the room is the ring round them, not subtracted.

A shaped window or hole under a sloping ceiling (a floor with `ceiling: {knee}`) is cut flat 5 cm under the ceiling's lowest point over its width, as a plain window's head is, so a round window on a knee wall becomes a round window with its top cut off. If less than 0.3 m is left it is left out, like a plain window. An outline that is not convex (a polygon with a notch) and sticks out cannot be cut honestly: the build stops with an error naming the opening; lower it or use a convex outline.

**Window coverings** (#479). `covering:` on a window says what hangs there, for example `covering: {type: roller, side: in, material: "#b9553f", entity: cover.x}`. Only windows without a `shape` take one.

| Key | Meaning |
|---|---|
| `type` | `venetian`, `roller`, `curtain`, `shutter` or `pleated` (required). |
| `side` | `in` or `out`. Default `out` for a shutter, else `in`. A curtain only hangs inside. |
| `material` | A material name or a colour. Each type has its own default colour. |
| `entity` | *(viewer)* A `cover.*` entity. It follows `current_position` (0 closed, 100 open) and `current_tilt_position`; without one it is drawn at rest. An unknown or unavailable cover is drawn at rest and greyed. |

In the viewer the covering moves with its entity; a closed one stops the direct sun through that window (its shadow; sky light is not dimmed). It is hidden with the upper part of the walls when they are cut. With control switched on, a tap opens, closes or stops it (never a `garage`, `gate` or `door` device class). `opening.set {opening, covering: {...}}` changes the keys given, `null` removes a key, `covering: null` removes it all. A file without `covering` builds exactly as before.

**Window wells** (#890). `window_well: true` on a window or door in an outer wall, or a mapping, digs out the ground in front of it when its lower edge is under the ground outside: `window_well: {depth: 1.0, grating: true}`. It belongs to the opening, so it follows when that is moved.

| Key | Meaning |
|---|---|
| `depth` | Clear depth out from the wall (default 0.9 m, a door 1.2). |
| `sides` | Clear room past the opening on each side (default 0.2 m). |
| `below` | How far under the sill its floor lies (default 0.15 m; under a door's threshold 0). |
| `rise` | How far the edge stands over the highest ground beside it (default 0.1 m). The edge is level, so on a slope it stands higher at the low side. |
| `thickness`, `material` | The retaining edge (default 0.15 m, `concrete`). |
| `grating` | `true`: a steel grating level with the edge. |

Wells whose clear spaces meet, or have less ground between them than an edge is thick, are one hole with one edge and the lowest floor of them; wells whose edges meet share the wall between them. Nothing is built where the ground does not reach over the well's floor, or in an inner wall; the plan still shows a well that is on in an outer wall. The ground, lawns and planting are cut there. The well is drawn in plan (also on the floor above and the site plan), section, facade, 3D and DXF (layer `WINDOW-WELLS`), its concrete is in the `foundation` report, and the design rule `window-well` says when one is deep without a grating (limit 1.1 m), stands where something else is, or is not reached by the ground. `opening.add` and `opening.set {opening, window_well: {...}}` change the keys given, `null` takes a key or the whole well away. In the editor: Properties of the window, **Window well**.

A wall can also run at an angle (`from: [8.4, 0]`, `to: [10, 1.6]`, a corner cut off): it is built along its own axis and turned into place. A door in it opens `left` or `right` (seen from `from` towards `to`).

**Curved walls** (#476). `bulge: 0.6` makes a wall a circular arc from `from` to `to` whose middle stands 0.6 m off the straight line between them: positive to the left looking from `from` towards `to`, negative to the right. It is the arc's sagitta in metres (not DXF's bulge, the tangent of a quarter of its angle): it can be read off a drawing, it stays the same when the wall is moved, and 0 (or no `bulge`) is a straight wall. At most half the distance from `from` to `to`: a half circle (two make a round room, or use four quarter circles). A curve tighter than the wall is thick is refused with its place.

```yaml
- {id: bay, from: [4, 0], to: [7, 0], bulge: -1.1, outer: true,      # a bay bulging south out of the façade
   openings: [{type: window, offset: 0.35, width: 0.8}, {type: window, offset: 1.4, width: 0.9}]}
- {id: apse, from: [0, 7], to: [0, 0], bulge: -3.5, outer: true}     # a round end: a half circle to the west
```

On a curved wall everything along it is measured along the arc of its centre line from `from`: openings' `offset` and `width`, finish bands' `offset` and `width`, electrical points' `offset`. The wall is built bent onto its arc (pieces within 1 cm of the true curve), windows and their frames and glass bent with it; a door's leaf and a window's covering hang straight across their opening's chord. Its sides are `left` and `right` (left: the side the arc bulges to when `bulge` is positive). At its ends it runs on along its tangent like a straight wall, and where it carries on another wall's line without a turn (a bay's end along the façade) both end at the joint; at a corner it is mitred like a wall at an angle.

A room drawn with a straight edge along a curved wall's chord (a `rects` room or `points`, the edge passing both of the wall's ends within half its thickness and 5 cm) follows the arc instead, at the edge's own distance off the wall's centre line: its outline, area, floor and ceiling take in the bay or give up the bulge. The file keeps the straight edge; the normalized room has the arc's points and `arcs: true`. An edge may be longer than the chord (the façade's whole edge past a bay). Two walls on one chord (two half circles) are taken by an edge each. An edge may also end part-way along the chord, where another wall ends on the curve: the room's side there runs on (or stops short) at the arc. Where a straight wall stands on the chord as well (a wall across the bay), the room ends at that wall.

The plan, the drawing and the editor draw it as an arc (opening widths along the arc; the drawing also writes its radius, to the centre line), the DXF as polylines with arc segments (vertex bulges), IFC walls and their openings as fine polygons along the arc (doors and windows straight across their openings), building.json and twin.json carry `arc: {bulge, radius, centre, start, sweep, length}` (degrees; `angle`, `origin` and `length` are the chord's). Clearance checks, walkways, the ground's cut-out and placing an opening by a point use the arc. A section cuts it as its straight pieces (within 2 cm of the arc); `elevation` draws a curved wall unrolled along its arc (offsets true, the curve not shown). Not yet: roofs over a curved plan are rectangles (a roof covers its `rect` or the outer walls' box).

`wall.set {wall, bulge}` curves a wall (0 or null straightens it); `wall.set {wall, through: [x, y]}` curves it through that point (written as its `bulge`). `wall.split` cuts a curved wall `at` metres along its arc into two arcs of the same circle, each with its own `bulge`. `wall.move` keeps the curve.

A door opening gets a door leaf, unless you set `leaf: false`. The leaf takes these settings (under `door:`):

| Key | Meaning |
|---|---|
| `name` | Must be unique. It gives the element id, for example `door:terrace-door`. Default `Door <floor> <wall>.<opening>`. |
| `entity` | *(viewer)* A door contact sensor. The leaf swings open while the sensor is on. |
| `lock` | *(viewer)* The lock in the door, `lock.x`. The Security layer in Live shows it beside the contact; it is never operated from there. |
| `hinge` | `start` or `end`: which end of the opening the hinge is at, counted from the wall's `from` point. A sliding door (see styles) slides towards it. |
| `opens` | The side the door swings to, or the side a sliding leaf runs on. `n` or `s` on an east–west wall, `e` or `w` on a north–south wall, `left` or `right` on a wall at an angle. |
| `swing` | How far it opens, in degrees (default 80). |
| `glass` | `[from, to]`: a glass strip, in metres from the hinge. |
| `material` | The leaf's material (default `door` in an outer wall, `door_inner` inside). |
| `outer` | Whether it is an outer door (default: whether the wall is outer). |
| `height` | The leaf's height (default `door_height`, moved as much as the door's own `head` is from the floor's). The frame over it comes down to the leaf, also when the hole is taller. |
| `open` | The angle it is drawn open at when it has no sensor. |
| `lift` | An overhead (garage) door: how far the leaf rises when open, in metres. Default its full leaf height; a lift device's own `lift` is used when the door has none. |

### Rooms

```yaml
rooms:
  - {key: living, name: Living room, area: living_room, rects: [[0, 0, 6, 4.6]], floor: herringbone}
```

| Key | Meaning |
|---|---|
| `key` | A short id. |
| `name` | What the viewer shows (default: the key, capitalised). |
| `rects` | One or more rectangles `[x0, y0, x1, y1]`. The first one holds the label. |
| `points` | Instead of `rects`: the room's outline as points, for a room that isn't made of rectangles (a cut-off corner). |
| `floor` | The floor's material (`wood_floor`, `herringbone`, `floor_tiles`, `stone_tiles`, `carpet`, `concrete` …), or `null` for none. |
| `ceiling` | The ceiling's material (`panel_white`, `boards`, a paint, `#rrggbb` …). Without it the ceiling is plain white. See below. |
| `area` | *(viewer)* The Home Assistant area id: its temperature and humidity sensors label the room. |
| `temperature`, `humidity` | *(viewer)* Sensors that override the area's. |
| `co2`, `pm25`, `voc` | *(viewer)* The room's sensors of carbon dioxide, fine dust (PM2.5) and volatile organic compounds, for the Air quality layer. |
| `counts_as` | `living`, `secondary` or `none`: what the room is in the area totals (default: worked out). See Area totals. |

`ha: none` on a room, opening, piece of furniture, device, lamp or motion, leak or power entry says it has no Home Assistant entity or area, so completeness does not count it as missing; nothing else reads it.

The card's `house.glb` (`build`, `publish`) carries these links. A GLB or IFC made for another program leaves out entity
ids and rooms' areas unless asked for (#722, [ifc.md](ifc.md#home-assistant-names-722)).

`room.set` changes `name`, `material` (the `floor` key), `ceiling`, `area`, `temperature`, `humidity`, `co2`, `pm25`, `voc` and `counts_as` of a room after `room.add` (`null` removes all but the name).

**A room's ceiling** (`ceiling: panel_white`, #892) is seen from inside only: in Walk, in the card's first person and in
rendered pictures taken inside, never from above. Each room has its own; there is no default for a floor or the house
(rooms' `floor` has none either). A flat ceiling lies under the floor above and is open where that floor has stairs or a
void. Under a roof it follows the slope and the flat part at the top, up into the dormers, and is cut out round roof
windows, whose reveals stay white. Boards run along the room's long side; in a room with a slope they run up the slope,
and the same way over the flat part. They cannot be turned, as floors cannot. Patterns made of rows, such as tiles and
brick, show as stripes on a flat ceiling. This is not a floor's `ceiling: {knee}`, which is the ceiling's shape.

#### Area totals

Living area (boarea), secondary area (biarea), footprint (byggnadsarea) and gross area (bruttoarea) per building (#882):
Studies ▸ Areas, `home-studio schedule <house> areas`, and the schedules of a drawing set. They follow the
Swedish standard SS 21054 as public sources give it (named in `src/geom/area-totals.ts`). They are an estimate, not a
certified measurement. Nothing is stored but a room's `counts_as`.

- **Living and secondary area** are measured inside the outer walls. Inner walls count, half to each room; of one thicker
  than 30 cm, 15 cm from each side. Stairs with their stairwell count on every floor. A `void` wider than 0.5 m does not
  count, a hatch does.
- **Height**: floor lower than 1.90 m does not count. Under a sloping ceiling the floor with 1.90 m or more counts, if at
  least 0.60 m wide, and 0.60 m further.
- **The ground**: a floor wholly under it is secondary. On one partly under it, living area is what lies within 6 m of an
  outer wall where the floor is level with or above the ground (10 cm is let by); the rest is secondary.
- **`counts_as`** decides over that. A garage, boiler room, refuse room or glazed veranda is secondary by the rules, but
  the program does not go by a room's name: say it with `counts_as: secondary`. `none` leaves both sums; the gross area
  stays the same.
- **Gross area**: every floor to the outer walls' outsides, by the same rules for height and voids. `alt compare
  --building` and the comparison of designs have another gross area: all floor, also under a low ceiling.
- **Footprint**: the ground floor's outside, with what sticks out over the ground (roofs, balconies, upper floors): lower
  than 3 m above the ground and more than 0.5 m deep, or up to 5 m above it and more than 1.5 m deep. A roof on posts
  counts. `limits` and setbacks go by the outer walls alone, or with all of the eaves (`count_eaves`).
- **Not known**: whether a room can be reached from inside, and what a detached building is used for. Decks without a roof
  are not counted. Outer walls that are curved or at an angle are measured by the rooms and walls instead.
- Planned parts (`built: false`) count in the editor and `schedule`, without what they replace; a drawing set leaves them out unless `--planned`.

#### The area and boundary length a person reads

A `points` outline may have small slips, which are passed over wherever the room is measured or checked (the file is
not changed by opening it): a corner within 1 mm of the one before (also the last against the first), and a spike that
goes out and straight back. A corner in the middle of a straight side is an ordinary corner. An outline that crosses or
touches itself is refused. Editing the room's shape writes the outline without the slips.

`rects` and `points` are stored as drawn: on the walls' centre lines, on their inner faces, or a mix. Wherever a room's
area or boundary length is shown or counted, it is the floor **inside the walls** (#712), worked out from the outline
and the walls (`src/geom/room-inside.ts`); nothing is written to the file.

- **Area**: the outline less what every wall (straight, slanted or curved, each at its own thickness, as built, with its
  run-on at the ends) and every solid `block` covers of it. A doorway's threshold is wall, not room. A partition stub or
  a chimney standing in the room is not floor. Where no wall is (an open plan border, a terrace) the outline counts.
  A piece thinner than 15 mm on average (an outline a few millimetres past a wall) is dropped, and so is a part walled
  off inside a smaller room's outline, which is that room's.
- **Boundary length**: once round that floor: along the walls' faces, across doorways at the face (door spans are
  included, as before), and round stubs and chimneys standing in the room.
- **Voids and hatches** are taken off the area as before; they do not change the boundary length. **Stairwells** stay in
  the area. **Sloped ceilings** change nothing; `area_190` is the floor inside the walls with 1.9 m or more.
- **Who reads it**: plan labels (editor, `preview`, drawing sheets, DXF), Properties and Measurements, the automatic room
  width and depth and typing a room side (`dimension.edit` with `room` and `side`), `query`, `inspect` (`size`, `area`),
  schedules (area, perimeter, floor and wall finishes), `quantities`, `materials` usage, the handbook, `alt compare`,
  `renovation`, building designs' floor area, `lighting`, a wanted area and `room.reach-area`, IFC
  `NetFloorArea`, the `ha_entities` area sensors and `twin.json` (`elements[].size.area` of a room's floor, `area_190`).
  Names and units are unchanged; the values are smaller than before wherever a room is drawn on centre lines.
- **Skirting and wall area** (`quantities`, schedules) are sampled every 5 cm along each wall's two faces, so they can
  differ from the boundary length by a few centimetres; skirting leaves out doorways, and the faces of blocks and the
  ends of stubs are not in them.

What keeps another measure, on purpose: IFC `GrossFloorArea` (the outline); `heatloss` surfaces and air volume, and so
its watts (from the outline; only the `area` it lists and its W/m2 are inside the walls); footprints, gross area, size
limits and setbacks (outer walls' outsides); what a `confirmed` mark protects on a room (the stored outline: it is not
refused because a wall got thicker); saved dimensions between room sides (the outline's sides); `alt compare`'s wall
length and wall area (per wall, along its centre line).

A wanted area (`constraints`, kind `area`) written before #712 is compared with the inside area: a room that used to
"hold" at 14.19 m2 now reads 12.00 and reports -2.19 m2. Nothing moves and no edit is refused; change the number, or
`room.reach-area` to move a wall.

### Stairs

```yaml
stairs:
  - {rect: [3.65, 4.75, 4.55, 7.6], up: n, rise: 2.7, steps: 15, material: oak}
```

`up` is the direction you walk when you go up (default `n`). `rise` defaults to the floor's height plus 0.2, `steps` to one per 18 cm. A straight stair without a landing may have a single step (`steps: 1`, a step up onto a deck); one that turns or has a landing needs at least two.

A stair can also start above the floor, have a landing, or turn:

```yaml
stairs:
  - {rect: [0.5, 0.5, 2.9, 3.7], up: n, shape: l, turn: right, width: 1.0}           # a quarter turn on a corner landing
  - {rect: [4.0, 0.5, 6.2, 3.5], up: n, shape: u, turn: left, width: 1.0, landing: 1.0}   # a half turn
  - {rect: [7.5, 0.5, 8.5, 5.5], up: n, landing: 1.0}                                 # a landing halfway
  - {rect: [10.5, 2.5, 11.5, 4.8], up: n, z: 1.35, rise: 1.35, steps: 8}              # from a half level up
```

| Key | Meaning |
|---|---|
| `z` | Where it starts, metres above the floor (a landing, a half level). Default 0; `rise` then defaults to the floor's height + 0.2 − `z`. |
| `shape` | `straight` (default), `spiral` (below), `l` (the first flight runs `up` along one side of `rect`, a square landing in the corner, the second flight runs the way it turns) or `u` (up one side, a landing across the far end, back along the other side). |
| `turn` | An `l` or `u` stair: `left` or `right`, the way it turns going up. |
| `width` | An `l` or `u` stair: the flights' width. Default: half the shorter side (`l`), half across (`u`). |
| `landing` | A straight stair: a landing this deep halfway up. A `u` stair: the landing's depth (default its width). |

`steps` counts every tread, a landing as one; the flights share the rest by their length.
`flights` instead gives each flight its own steps, a list with one whole number (1 or more) per flight in the order walked: `flights: [6, 7]` is a 6-step flight, whose last step is the landing, then a 7-step flight, 13 equal risers in all. The list's length must match the stair's flights (1; 2 with a landing, `l` or `u`); the total is the stair's steps and sets the rise per step, so leave `steps` out (or make it equal). Without `flights` the flights share by length.

An `l` or `u` stair can turn on **wedge steps** (winders) instead of a landing, and a stair can be a **spiral** round a centre pole:

```yaml
stairs:
  - {rect: [0.8, 1.2, 3.2, 4.2], up: n, shape: l, turn: right, width: 0.8, winders: 3, steps: 15}    # three wedge steps in the corner
  - {rect: [4.0, 1.4, 5.8, 3.8], up: n, shape: u, turn: left, width: 0.85, winders: 6, steps: 16}    # six, three in each corner
  - {rect: [6.6, 1.6, 8.6, 3.6], up: n, shape: spiral, turn: right, steps: 15, railing: left}        # 2 m across, once round
  - {rect: [9.3, 1.5, 11.5, 3.7], up: n, shape: spiral, turn: left, degrees: 270, well_shape: square}
```

| Key | Meaning |
|---|---|
| `winders` | An `l` or `u` stair: how many wedge steps it turns on, 2 to 6 (`l`, usually 3) or an even number from 4 to 12 (`u`, usually 6). There is then no landing (leave `landing` out). The wedge steps count in `steps`; `flights` lists only the straight steps before and after the turn (0 where the turn is at the foot or the top), and the wedge steps come on top. |
| `turn` | A spiral too: the way it turns going up. The pole is on that side. |
| `rect` | A spiral's is the square round it: its side is the diameter, its middle the pole. |
| `up` | A spiral's is the way one walks on its first step. |
| `degrees` | How far a spiral turns, 90 to 1080 (default 360, once round). |
| `pole` | A spiral's pole, its diameter (default 0.1). The steps are at least 0.4 m wide. |
| `well_shape` | The opening above a spiral: `round` (default) or `square`. `stairwell.set {shape}`. |

Every step rises the same. The depth of a wedge step is measured on the **walking line**, the middle of the flight (midway between the pole and the outer edge of a spiral). The wedge steps reach a little into the flights, as far as makes them and the straight steps equally deep there, but are never less than 5 cm at the narrow end. `stair.add`, `stair.set`, Properties and the design rule `stair-turn` say when they are under 22 cm deep on the walking line, uneven, too narrow at the inner end, or leave less than 2 m of free height under the turn above.

One steps off a spiral straight on, or, when it turns more than 300 degrees, out over its edge; the opening above leaves the floor there, and both plans show the way with an arrow. A spiral has no `width`, `landing` or `flights`. Its railing stands on the outer edge (`railing` names that side: `right` when it turns left); `under: solid` is refused when it turns more than once.

A stair can have a **railing**:

```yaml
stairs:
  - {rect: [0.5, 0.5, 2.9, 3.7], up: n, shape: l, turn: right, width: 1.0, railing: both}
  - {rect: [9.5, 1.5, 12.0, 2.5], up: e, railing: right, railing_material: walnut}
```

| Key | Meaning |
|---|---|
| `railing` | `left`, `right` (as you walk up), `both` or `none` (default `none`: no railing); or `{component: <railing component>, side}` (#222, see Components).  Posts and a handrail 0.9 m over the treads follow each flight's side edge; round a landing the rail goes the way that does not cross where a flight enters or leaves it (an L stair's outer rail turns the corner, its inner rail meets at the corner post; a U stair's inner rail runs across the well). |
| `railing_material` | The posts' and handrail's material (a material id or `"#rrggbb"`), default `steel`. Only with a `railing`. |

The railing is its own object `Stairs N railing` (role `stairs`); the stair's treads are the same with or without it. **Make railing editable** (`railing.free {from: ground.stairs[0]}`, #764) turns it into railings of their own that follow the flight (see Railings, On a stair).

A stair is open treads unless something is **under** them (Properties, **Under the steps**: open, closed or solid):

```yaml
stairs:
  - {rect: [3.74, 6.52, 5.89, 8.65], up: w, shape: u, turn: left, width: 1.06, landing: 0.93, rise: 2.7, steps: 16, material: oak, under: 0.2}
  - {rect: [0.5, 4.0, 1.5, 6.5], up: n, under: solid, under_material: wall}
```

| Key | Meaning |
|---|---|
| `under` | `solid`: filled below the treads and landings down to the floor (or to the stair's foot, when it starts below the floor with a negative `z`: front steps from the garden); a depth in metres: a closed stair, each step filled that deep under the step below it (a stepped underside). |
| `under_material` | Its material, default `white`. Only with `under`. |

A stair that climbs to a floor leaves that floor **open over its treads** (a stairwell), with a balustrade round the opening. Both come from the stair, nothing is drawn twice:

```yaml
stairs:
  - {rect: [3.74, 6.52, 5.89, 8.65], up: w, shape: u, turn: left, width: 1.06, landing: 0.93, well_rail_height: 1.0, well_rail_material: "#2b2f33"}
  - {rect: [0.5, 4.0, 1.5, 6.5], up: n, well: false}          # the floor above stays closed
```

| Key | Meaning |
|---|---|
| `well` | `false`: the floor above is not opened over this stair (default `true`). The opening is every tread whose top is more than 2 cm under the floor above's level, as one or more rects; the room floors of that floor are cut by it (`rects` and `points` rooms; a hollow `points` room stays whole). A stair that does not end within 0.35 m of a floor's level opens nothing. |
| `well_rail` | `false`: no balustrade round the opening (default `true`). It stands 3 cm outside the opening's edge, on the floor above, except along a wall of that floor and where the stair arrives on the floor. |
| `well_rail_height` | The balustrade's height over the floor above, default 0.9 m. |
| `well_rail_material` | Its material, default `steel`. |

The plan of the upper floor draws the opening (light fill, dashed edge, a cross) and the balustrade as a heavy line. The 3D view cuts the stair, its railing and what is under it at the floor's view height (`cut`) like the walls: the part above is a separate object (`Stairs N upper`, extras `upper`), shown with whole walls and from outside.

**Floor openings without a stair** (#475): a floor's `voids` open it where no stair climbs, for a double-height room under a gallery, a void over a hall or a loft hatch:

```yaml
voids:
  - {id: gallery, rect: [1.0, 1.0, 4.0, 3.5]}                           # kind void: a balustrade along its open edges
  - {kind: hatch, points: [[6, 4], [7, 4], [7, 4.7], [6, 4.7]]}          # a hatch: no balustrade
```

`rect`, or `points` whose edges run along x or y; `kind` `void` (default) or `hatch`; `guard` a balustrade (0.9 m, steel) along the edges not on a wall (default `true` for a void, `false` for a hatch; none between the void and a stairwell beside it; `{height, material}` for another, or `{component: <railing component>}`, #222); `id` and `name` are optional. It is cut like a stairwell: that floor's room floors, slab and build-up (the ceiling of the room below, which sees up into the space), drawn in its plan with the dashed edge and cross. A room's area in the room schedule leaves it out; `void.add` and `void.set` report each room's `area`, `open` and `net`. The stairwell check counts a void as an opening: a stair under one is open, and a void beside a stairwell is not that stairwell out of line. Commands `void.add`, `void.set`, `void.delete`.

An `id` on a stair is its own name, written when a rule names it (Constraints).

A stair between two floors climbs from its floor to the next one up: the editor's Stair tool and `stair.add` set `rise` to that gap (less `z`), so a stair on a basement whose floor above is 2.6 m up rises 2.6 m whatever the basement's own height. A **split-level** stair is two stairs: one from the floor to a landing (`rise` to the landing), one from the landing (`z`) to the floor above, or a `u` or `l` stair when its landing is between its flights.

### Furniture

```yaml
furniture:
  - {type: sofa, at: [3.0, 1.0], size: [2.4, 0.95], rot: 0, material: fabric}
  - {type: kitchen, at: [9.54, 2.0], rot: 90, size: [3.2, 0.62]}
  - {type: paving, rect: [4.6, 8.15, 5.6, 14], material: pavers}
  - {type: sideboard, model: lib:sideboard-oak, at: [2.2, 3.1], rot: 90}
  - {type: parts, at: [2, 2], parts: [{box: [-0.3, -0.3, 0.3, 0.3, 0, 0.5], material: oak}, {ball: [0, 0, 0.7, 0.2]}]}
```

Another piece in the same place: `item.replace {id, type and/or model, size?, material?, name?, …options}` (#724). The entry keeps its id, `at`, `rot`, `z`, `name`, `entity`, `notes` and other keys that are not about the old piece's look; an entry with a `rect` gets `at`, its middle. Without `size` it is the model's or the type's own. The command keeps the name unless `name` gives another (#728).

| Key | Meaning |
|---|---|
| `at` | The centre. |
| `rect` | Instead of `at` and `size`. |
| `size` | `[width, depth, height]`. |
| `rot` | Degrees counter-clockwise. At `rot: 0` a piece's width runs east–west and its front faces north. |
| `z` | The base's height above the floor. |
| `material` | A material id or `#rrggbb`. |
| `name` | The thing's name. |
| `id` | Optional: the thing's stable id (also on devices, lamps and `site.outdoor` entries). Without one it is made from the floor, type and name (`ground:sofa:sofa`; a second sofa named the same on that floor is `ground:sofa:sofa-2`; a garden thing's starts with `site:`), so adding or removing other entries doesn't change it, but renaming does. Ids must be unique in the house. |
| `model` | Draw it with a model, stretched to `size`: `lib:<id>`, a model from home-studio's model library (`library/models/index.json` lists them with their size, `type` and usual height `z`; with one that names a `type`, use that type, and `material` paints its main part; the sizes `size` leaves out are the model's own, so `size: [2.4, 1.6]` on a rug keeps the rug's height); `house:<id>`, one of the house's own `models:` (see Models); a [Kenney Furniture Kit](https://kenney.nl/assets/furniture-kit) name (`loungeSofaCorner`, `bedBunk`, `kitchenStove` …); or your own `.glb` file (a path relative to the house file). |
| `keep_materials` | For a `.glb` or library model: `true` draws the file's own colours (its pictures are not drawn), `false` paints its parts with the thing's materials. `painted` draws the file's own colours, except the parts this thing names by key (`frame`, `fabric`, `soft`, `metal`, `soft_metal`, `dark`, `plant`, `legs`, `bedding`): `{type: armchair, model: lib:armchair-oak, keep_materials: painted, fabric: "#8c3b2e"}` has a red seat on its own oak (#995). A material with a pattern keeps its pattern, a plain colour covers what was there. `material` is not shown with `painted`: name the part. Default: `false` for your own `.glb`, what its `model.json` says for a library model. |
| `facing` | For your own `.glb`: the side its front faces in the file (`s`, the glTF convention, by default). |
| `style` | `simple` draws the plain built-in shape instead of the library model. |
| `frame`, `fabric`, `soft`, `metal`, `soft_metal`, `dark`, `plant`, `legs`, `bedding` | Materials for a library model's parts: wood, upholstery, sheets and porcelain, metal, painted metal, dark metal or plastic, leaves (`plant`, but on a tree, bush, hedge, flowerbed or planter that key says which plant it is, and is no colour); a chair's or sofa's legs, a bed's bedding. `material` paints the main part. `library/paint-parts.json` lists the keys each model has, the main part first. A library model with `keep_materials` in its `model.json` keeps its own colours and shows these only with `keep_materials: painted`; `paint` there says which of its materials each key paints. |
| `role` *(viewer)* | What the thing is to the viewer: `stairs`, `window`, `door`, `walls`, `ceiling` … Without it a thing is furniture (`ground_item` on the ground). |
| `upper` *(viewer)* | `1`: a part above the cut, shown with the walls at full height; `2`: one that never fades. |
| `shell` *(viewer)* | `true` or `1` marks part of the floor's outside. Use `false` or `0` to disable. With `upper`, it shows only from outside. |
| `ceiling` *(viewer)* | `true`: a ceiling part. With `upper`, it is not shown with the walls at full height. |
| `stretch` *(viewer)* | A door leaf's height as a factor (`0.9`), in the views with walls at full height or from outside. A GLB made for another program has it in the leaf's scale already. |
| `greens` *(viewer)* | A bush's `clump` in several greens: a list of material ids, the big ball's first, then the small ones' in turn. Replaces `material` and `alt`. |
| `lamp` *(viewer)* | `lamp: light.x` links the item to that light (tap toggles it, the glow follows). Any other `lamp:` value is paint for the model's lamp-role parts: a material name or a colour, e.g. `lamp: porcelain`. |

An own `.glb` keeps its file's origin: the item's position is where the file's origin lies, and the model is drawn as the file places it. A size within 0.5 mm of the model's own size is taken as that size, so the model is not stretched.

Sofas, armchairs, beds, tables, chairs, desks, wardrobes, sideboards, fridges, washing machines, toilets, washbasins, bathtubs and plants are drawn with low-poly models from the Kenney Furniture Kit (CC0), painted with the thing's materials. Set `defaults: {furniture: simple}` for plain shapes everywhere.

The types are:

| Group | Types |
|---|---|
| Your own shapes | `box`, `cylinder` (`r`, `h`), `parts` |
| Living room | `sofa`, `armchair`, `rug`, `sideboard`, `bookcase`, `piano`, `plant`, `tv`, `speaker` |
| Tables, chairs and storage | `table`, `round_table`, `chair`, `desk`, `wardrobe`, `closet` (a box with doors: `doors`, `door_style`: `sliding` or `hinged`; `material` the doors, `frame` the carcass; `sensor_doors: [2, 3]` with an `entity` (a binary_sensor): those sliding doors, counted from the left as seen from the front, open while the sensor is on, each sliding one door width towards its left neighbour (the first one to the right); sliding closets only) |
| Bedroom | `bed` |
| Kitchen | `kitchen` (a fitted run of standard units: `units` a count of equal fronts or a list of front widths in metres from the left as seen from the front (`[0.6, 0.4, 0.8]`; what is left of the run becomes a filler panel at the right); an entry may be `{w, kind, drawers}` (#222): `kind: drawers` a stack of drawer fronts (`drawers`, 1 to 6, default 3) with a handle on each, `tall` a tall cabinet from the plinth to the wall units' top (or 2 m when there are none) with an upright handle, no worktop or wall unit over it (never where the sink or hob is: put it at an end), `corner` a blind corner (a plain panel without a handle where another run meets this one), `door` the plain front, `filler` a panel without a handle of any width (a mirrored run uses it for the leftover, which is then on the left); the plan draws a tall unit as a box with a cross, a corner with a diagonal and drawers as two lines along the front (`units: [{w: 0.8, kind: corner}, 0.6, {w: 0.6, kind: drawers}, {w: 0.6, kind: tall}]`); a run without kinds builds and draws as before, `handle`: `bar`, `knob` or `none`, `plinth` the toe kick's height (0.1; 0 for none), `counter` the worktop's top height (0.91), `sink`, `hob` (`true`: at the left end as seen from the front; `right`: at the other end), wall units `upper`; `material` the fronts, `upper_material` the wall units' fronts when they have another colour (#1000), `worktop`), `island` (the same keys, no wall units), `kitchen_unit` (one cabinet, see below), `fridge`, `oven` (a tall cabinet with a built-in oven), `dishwasher` |
| Bathroom and laundry | `toilet`, `washbasin`, `bathtub`, `shower`, `washer`, `dryer`, `sauna_heater` (a floor-standing electric heater with its stones), `sauna_bench` (slatted benches that fill their width; `levels`: 1, or 2 (default) with the upper step behind and the lower one at half its height; `material` the wood) |
| Heating | `radiator`, `wood_stove` (`base`: `legs` (default) or `pedestal`), `fireplace` (an open fire in a surround with a mantel shelf and a chimney breast; `front: insert` gives it a glass door), `tiled_stove` (a kakelugn; `shape`: `round` (default) or `square`), `water_heater`, `wall_heat_pump` (the indoor unit; placed 2 m up) |
| Garden and driveway | `car`, `tree` (`r`, `trunk`, `shape`: `round`, `conifer` (a spruce), `pine` or `birch`; `h` its height, which a conifer or pine is drawn to; each tree is drawn a little different in height, width, lean and turn, from where it stands and `seed` (a measured one, with `source`, within a few per cent). A pine has a grey-brown foot, orange-brown bark above it (`pine_bark_grey`, `pine_bark`) and `pine_needles`; a spruce is `conifer`. In the editor, Properties ▸ Kind (Round, Birch, Spruce, Pine) changes one or several selected trees at the height they have: it writes `shape` with `h` for a spruce or pine, or `trunk` for a round tree or birch; `source: chm` or `osm` for one from open data, see Trees from open data), `bush` (`r`, `shape`: `clump`, `ball`, `grass` or `column`; `alt` a second green), `hedge` (`leafy: false` for a plain block), `paving` (`h`), `pergola` (`h`, `roof`: `slats`, `solid` or `glass`, `open`: the side against the house; shows only in the outside view, like the roofs, unless `exterior: false`), `fence`, `water` (a pond, `rim: false` for no stones), `flowerbed` (`colors`, `density`), `planter`, `shed` (`roof`, `door`), `parasol` (`r`), `trampoline` (`r`), `mailbox`, `lamppost` (`h`), `stones` (stepping stones along `points`) |
| Boats | `sport_boat` (a motorboat with a windscreen, seats in the bow, a sun pad over the engine, a bathing platform and a stern drive; 2.24 × 5.5 × 1.5 m) and `small_motorboat` (an open boat with benches, a steering console and an outboard; 1.75 × 4.8 × 1.2 m). The sizes are typical for such boats and are the whole boat over all, with its platform or motor; any `size` stretches it. `material` is the hull, `stripe` the stripe along it and `fabric` the cushions. The bow points north at `rot: 0` |

**Fires and their flue pipes (#879).** `wood_stove`, `fireplace` and `tiled_stove` have `flue`: `ceiling` (default) takes the pipe straight up to the ceiling over it, which follows the roof on a floor with a sloping `ceiling`; `wall` bends it into the wall behind the stove; `none` leaves it out, for one that stands against a chimney. A `fireplace` has no pipe: `flue: ceiling` (default) builds a chimney breast in the surround's own material up to the ceiling, and `none` leaves it for one built against a real chimney. The pipe or breast is not counted in the thing's `size`, so clash and height checks do not see it: they say nothing about a cabinet over a stove or a floor or opening the flue runs into, so check those yourself. A chimney stack through the floors is not made by these.

**Appliances (#880).** `dishwasher`, `dryer` and `oven` are drawn with ready-made models, painted white unless `material` says otherwise. Linked to Home Assistant (`entity`) they behave as any furniture with an entity does; a `water_heater` or `wall_heat_pump` placed from the Furniture tab is written with `kind: heat`.

**Kitchen cabinets one by one (#937).** `kitchen` draws a whole run at once; `kitchen_unit` is one cabinet of it, to pick and put side by side as in a flat-pack kitchen. `unit` says which: `base_door` (default), `base_drawers`, `base_oven`, `base_dishwasher` (a front for a built-in one), `base_pullout`, `base_corner`, `base_open`; `wall_door`, `wall_glass`, `wall_open`, `wall_corner`, `wall_hood`; `tall_larder`, `tall_fridge`, `tall_oven`; and the loose parts `worktop`, `plinth` and `panel` (a cover panel for an end). `front_style` is `flat` (default) or `framed`; `handle` `bar`, `knob` or `none`; `hinge` the side a single door hangs on seen from the front (`left`; a front wider than 0.6 m has two doors); `drawers` 1 to 6 (3); `sink: true` (a bowl with its tap) or `hob: true` on a base cabinet; `downdraft: true` with a hob: it has its own extractor, a grille from front to back between its zones, and needs no hood (#1030); `microwave: true` on a `tall_oven`: a microwave over the oven (without it the doors come down to the oven); `plinth` the toe kick's height (0.08). `material` paints the fronts, `frame` the body (as the fronts unless given), `worktop` its piece of worktop (`none` leaves it off, for one long `worktop` over several), `metal` the handles. Any width works, usual ones are 0.2, 0.3, 0.4, 0.6 and 0.8 m, and the frames, handles and gaps keep their size. Cabinets of one height and depth meet exactly when their centres are half their widths apart: base and tall ones are 0.62 m deep with one front plane, the worktop is at 0.91 m as a run's is, wall ones are 0.39 m deep and hang at `z: 1.48` (the hood at 1.68), and their tops meet a tall cabinet's: 2.08, 2.28 or 2.48 m for wall cabinets 0.6, 0.8 or 1.0 m high. A corner cabinet (0.88 × 0.88 m, on the wall 0.65 × 0.65 m) has its corner at the back on the left of its own axes (−x, −y) and takes a run on both sides. In the editor a new cabinet let go near the end of another goes against it.

**Kitchen builder (#939).** Cabinets that carry the same `run: <name>` on one floor are a kitchen run: a row along a wall, put together and changed with commands that keep them side by side, so that their worktop and plinth follow (each base cabinet has its own plinth; the worktop is one piece, see below). A run has a floor row (base and tall cabinets and cover panels) and a wall row (wall cabinets); each is packed from the run's start, the back corner at its left end as seen from the front, towards the right (the cabinets' −x), backs in line, and a wall cabinet that would hang in front of a tall one goes past it. The loose `worktop` and `plinth` are not part of a run. Standard widths are 0.2, 0.3, 0.4, 0.5, 0.6 and 0.8 m (a corner cabinet and a panel have their own); any other width works and is noted in the parts list.

```yaml
furniture:
  - {id: kitchen-1, type: kitchen_unit, unit: tall_fridge, run: kitchen, at: [3.3, 0.31], size: [0.6, 0.62, 2.28]}
  - {id: kitchen-2, type: kitchen_unit, unit: base_drawers, run: kitchen, at: [2.8, 0.31], size: [0.4, 0.62, 0.91]}
  - {id: kitchen-3, type: kitchen_unit, unit: base_door, run: kitchen, at: [2.2, 0.31], size: [0.8, 0.62, 0.91], sink: true}
  - {id: kitchen-4, type: kitchen_unit, unit: wall_door, run: kitchen, at: [2.7, 0.195], z: 1.48, size: [0.6, 0.39, 0.8]}
```

**Round a corner (#944).** A run turns where a corner cabinet stands: the cabinets to its right go along the next wall, a quarter turn on (`rot` less 90), from the corner cabinet's other side. One corner makes an L, two a U; each straight part is a leg, and the run has one name. Nothing else is written: each cabinet keeps its own `at`, `rot` and `size`, so a run can be written by hand. `corner` says what the corner cabinet's fronts are:

| `corner` | Fronts | `size` (first the wall on its left, then the one on its right, seen from the front) |
|---|---|---|
| `square` (default) | two at a right angle | `[0.88, 0.88, 0.91]`, or 0.9 each; on the wall 0.65 (or 0.6, 0.68) |
| `diagonal` | one across the corner | `[0.9, 0.9, 0.91]`, or 0.88; on the wall 0.6 (or 0.65, 0.68) |
| `blind` (base only) | one door; the rest is behind the other row, with a filler on each side of the inner corner | `[1.28, 0.68, 0.91]` stands along the wall on the left, `[0.68, 1.28, 0.91]` along the one on the right |

```yaml
furniture:                                   # an L in the corner at (0, 0)
  - {id: k-1, type: kitchen_unit, unit: base_door, run: k, at: [1.28, 0.31], size: [0.8, 0.62, 0.91], sink: true}
  - {id: k-2, type: kitchen_unit, unit: base_corner, run: k, at: [0.44, 0.44], size: [0.88, 0.88, 0.91]}
  - {id: k-3, type: kitchen_unit, unit: base_oven, run: k, at: [0.31, 1.18], rot: 270, size: [0.6, 0.62, 0.91], hob: true}
```

The first corner cabinet stays where it is when the run changes, and the leg before it grows to the left. A wall corner cabinet hangs over the base one; without one the wall cabinets stay on their own leg, clear of each other in the corner. **The worktop of a run is one piece** over all base cabinets that stand end to end with the same `worktop` and height, round the corner too, with a hole for each sink and hob; a tall cabinet, a panel, another material or a cabinet moved away ends it. It is worked out when the kitchen is drawn and is not in the file; loose cabinets keep a piece each. A sink or hob stays 7.5 cm from the inner corner.

`kitchen.corner {run, side: left|right, corner?, w?, long?, wall?, snap?}` puts a corner cabinet at that end of the run and moves the run along its wall so that it stands in the room's corner (`snap: false` keeps the run); with wall cabinets it brings a wall corner cabinet (`wall: false` leaves it out). What does not fit between the walls is refused with both lengths. `kitchen.corner {id, side}` takes the corner, and the cabinets past it, to the other end of those on the other wall. `kitchen.add` with a `base_corner` at any `index` turns the run there, `kitchen.set {id, corner?, w?, long?}` changes one (`long`: the wall a blind one stands along), and `kitchen.remove` straightens the run again, with its end in the corner. `kitchen.add {unit: wall_…, leg}` hangs a wall cabinet on that leg, 1 the leftmost. The change says `moved`, and `gap` when space is left between the cabinets and a wall.

Commands: `kitchen.add {run, unit, w?, index?, floor?, start?, rot?, id?, …options}` adds a cabinet (`index` its place in its row, 1 = the left end; default the right end; a new run needs `floor`, `start` [x, y] and `rot`; a start inside a wall or up to 0.3 m in front of one goes onto the wall's inner face, so the cabinets never sink into it (`snap: false` keeps it as given); it takes the run's `material`, `frame`, `handle`, `front_style`, `worktop` and `metal`; without `id` it is `<run>-<n>`); `kitchen.set {id, unit?, w?, …options}` swaps its kind (taking that kind's depth, height and height above the floor) or width, or changes `drawers`, `sink`, `hob`, `hinge`, `name` and the look (null removes); `kitchen.move {id, to | by}` moves it along its row; `kitchen.remove {id}` takes it out and the rest close up; `kitchen.style {run, material?, frame?, handle?, front_style?, worktop?, metal?, plinth?}` sets the look of all its cabinets; `kitchen.layout {run, start?}` lines a run up again in the order its cabinets stand (after a hand move, or after `item.set {run}` on loose cabinets); with `start` it moves the run there, onto a wall's inner face as above. In the editor (#945), a cabinet placed from the Furniture tab right beside another joins that one's run (two loose ones start a new run, named `kitchen`, `kitchen-2`, …, against the wall behind them), and Properties has a Kitchen run section for a cabinet in a run: its kind, a standard or typed width, move left or right, add a cabinet beside it, remove it, and the parts list; a loose cabinet can start a run there. `home-studio kitchen <house.yaml> [--run R] [--json]` is the parts list: the cabinets left to right, the same ones counted, the worktop (one piece per stretch of base cabinets between tall ones, its length along each wall when it goes round a corner), its cut-outs for sink and hob, the plinth's length along its front, and notes. In Properties a run has **+ Corner left** and **+ Corner right**, and a corner cabinet its fronts, its size and its end of the run; a click on the worktop takes the cabinet under it.

**Boats and water (#852).** A boat whose middle lies in drawn water (a `water` or `pool` feature of the site, or past the plot's edge where a lake goes on) floats: it is drawn at its waterline in that water, whatever the ground's height there, with its motor down, and `z` (usually none) lifts it from that. This is the same for a boat in `site.outdoor` and one in a floor's `furniture`. Anywhere else it stands on its keel at the ground or the floor, with the motor tilted up. `afloat: true` floats it where no water is drawn, at the level of the ground; `afloat: false` stands it on the ground even in drawn water.

`type: import` entries (a whole `.glb` brought in with `model:`, changed object by object with `place:` and `drop:`) still load, for houses converted from hand-built scripts; home-studio's converter turns them into proper entries.

### Devices

Devices are furniture with an `entity` and a `kind` *(viewer)*. A device may have a `model:` like any furniture (`lib:<id>`, or a `.glb` path relative to the house file; `device.add` and `device.set` take it and refuse an unknown `lib:` id), so it is drawn as that model instead of a box; it keeps its entity. The kinds tell the viewer how the thing follows Home Assistant:

| kind | entity | the viewer shows |
|---|---|---|
| `screen` | media_player | the screen glows while playing (use `type: tv`) |
| `speaker` | media_player | rings of sound while playing. For the audio planner (#325) it also takes `height` (acoustic centre, m; default 1.0), `facing` (degrees ccw from east; else the front given by `rot`, which faces north at 0), `pair` (an id shared by a stereo pair) and `role` (`left`, `right`, `center`, `sub`, `surround`) |
| `listening` | none | a listening position for the audio planner (`at`, `height` default 1.1 m, `facing`, optional `room`); it needs no `type`. It is never built in 3D and nothing is exported |
| `running` | binary_sensor / switch | a status light while on; `steam: true` also sends up steam; `remaining: sensor.…` (minutes left) and `status: sensor.…` (its programme's state). With `progress: sensor.…` (percent) a tag says how far it has come and the time left while the entity is on, `printing` or `running`, and a model's `Bed` material glows (a 3D printer) |
| `heat` | climate | a warm glow while heating (`type: radiator`) |
| `fridge`, `meter` | any | tap for details; a meter with `power` shows it in a tag |
| `turntable` | media_player | spins while playing from its line or phono input |
| `water` | switch / valve | sprays while on (a garden tap) |
| `charger` | sensor (charger mode) | glows while charging; with `power` a tag says the kW and the car's charge (`soc`, else the car's battery) |
| `battery` | sensor (charge %) | a bar that fills with `soc`, green while charging and amber while giving, grey when unknown; a tag with the charge and the `power`. `power` is positive into the battery and negative out of it; a `status` text saying it is charging, discharging or on battery decides over the sign. A UPS is one too: give it `soc` and `status` (NUT's `OB` marks it on battery) and no `power`, its load goes in `tags` |
| `inverter` | any | a status light (red when `status` says fault or error) and a tag with the `power` |
| `car` | sensor (battery %) | shown while `presence` is home; `lock` |
| `lift` | binary_sensor or cover | a garage door that opens with its sensor, or follows a `cover.*` entity's position; Studio never moves it |
| `slide` | binary_sensor | a sliding door (a wardrobe's) that slides `slide` metres along its width (negative: the other way) while the sensor is on |
| `heatpump` | binary_sensor (heating) | pipes glow; `tap`, `boost`, `hot_water`, `supply`, `label` |
| `mower` | sensor (activity) | drives its zone while mowing; `location` |
| `vacuum` | vacuum | a status light while it cleans |
| `access_point`, `router`, `coordinator`, `border_router` | any | nothing yet; radio sources for the coverage estimate (Wi-Fi, Zigbee, Thread; see Radio coverage). Any device may carry `radio:` instead |

A piece of `furniture` drawn as one of the Tech library models (`lib:home-battery`, `lib:printer-3d` ...) and given an `entity` is that model's kind when the file says no `kind`; the editor also writes the kind when you link it, a car charger's too. Properties has a field for each of the entities above that the thing can take, and for its readings.

`soc` (charge, %) and `power` (W or kW) are sensors; an entity that itself is a charge in % or a power needs no key of its own.

Any device may carry `tags: [{entity: sensor.x, label: Load}]`, at most 3: each is shown in a tag over the thing as label (default: the entity's name), value and unit, `?` while it is unavailable or unknown, with `◷` while the connection is stale. A player's song or show is in a tag while it plays (`speaker`, `screen`), and on a screen its `entity_picture` too, where the host can load it (the Home Assistant card; Studio's dev server shows the title only).

A device can stand in the garden: an entry of `site.outdoor` with a `kind` is a device (`device.add` with `floor: site`; `device.set` and `device.delete` find it by its `site:` id). The viewer keys above (`alert`, `remaining`, `status`, `steam`, `tap`, `boost`, ...) are passed on by `device.add` / `device.set`, null removes one. The top-level `grid`, `car` and `twin` are set with `grid.set` (`sensor`, `at`, `floor`, `street`, `entry`), `car.set` (`name`, `charger_mode`, `presence`, `windows`, `doors`, `label`, `cable`, `floor`) and `twin.set` (`path`: a dotted key like `mower.zones`, `value`; null removes it); null removes a key of `grid` and `car`, and an empty one goes.

A mower or a vacuum that says where it is can be followed as it drives (#948): `track` on a device of kind `mower` or `vacuum` (or `running`, for a vacuum placed as a machine that runs), in a floor's `devices` or in `site.outdoor`.

```yaml
site:
  geo: {lat: 59.0, lon: 18.0}
  outdoor:
    - {type: box, model: "lib:robot-mower", kind: mower, name: Mower, at: [14, 6], entity: lawn_mower.mower,
       track: {source: gps, entity: device_tracker.mower}}
floors:
  - devices:
      - {type: cylinder, kind: vacuum, name: Vacuum, at: [1.2, 3.4], r: 0.18, h: 0.1, entity: vacuum.robot,
         track: {source: sensors, position: {x: sensor.robot_x, y: sensor.robot_y}, map: {offset: [2.1, 3.0], rotate: 90, scale: 0.001}}}
```

- `source`: `gps` (latitude and longitude, placed through `site.geo`) or `sensors` (x and y in the robot's own coordinates, placed through `map`), or `mammotion` (#952, a mower's own map; below). The vacuums' sources are below.
- `entity`: the entity with the position when it is not the device's own, for `gps` a `device_tracker`. Or `position`: two sensors, `{lat, lon}` or `{x, y}`.
- `map`: from the robot's own coordinates to the house: `mirror` (its y grows the other way), then `scale` (metres for one of its units), then `rotate` (degrees counter-clockwise), then `offset` ([x, y] in metres). With `gps` it is a small correction in metres.
- `floors`: the robot's own map names (or ids), each with the floor it is of. A map that is not in the list is not shown.
- `maps`, `selected` and what else `map` can hold: a vacuum with several maps, below (#957).
- `source: mammotion`: for a Mammotion mower with the Mammotion integration in Home Assistant. `entity` is its `lawn_mower` (left out when the device's own `entity` is it), and `position` its `device_tracker`. The house needs `site.geo`. The mower's areas with their names, obstacles, fences, dock and base station are drawn, and while it works also the planned way and the part that is mown. The integration's own map offset is already in what it answers; `map` is a correction on top of it.
- Setting `map` by hand is seldom needed: **Line up the robot's map** (#953, in Search, the robot's Properties, Show ▸ Robots on a plan, and House settings ▸ Place on map) shows what the robot has told Home Assistant faintly over the plan. Drag and turn it, or pick two or three places on it and where each is in the drawing; it says how far off the points are and asks before it takes a fit more than 1 m off. A mower's map is only moved and turned; a vacuum's may also be made larger or turned over. Done writes `track.map` as one step; `site.geo` never changes.

```yaml
    - {type: box, model: "lib:robot-mower", kind: mower, name: Mower, at: [14, 6], entity: lawn_mower.mower,
       track: {source: mammotion, position: device_tracker.mower}}
```

- What it is doing comes from the device's `entity` (`lawn_mower`, `vacuum`) or its `activity` sensor. Where it stands in the house (`at`) is its dock.

Live and the dashboard's 3D view then show the robot where it is, the line it has driven the last hours and, when known, the way it will take. A mower's `device_tracker` needs `latitude` and `longitude`; the house needs `site.geo` (Check the house and the robot's Properties say so when it is missing, and also when a vacuum's own map is not lined up yet). Without news for two minutes while it works it is drawn grey, with how long ago it was seen. In Live's simulation a followed robot drives a made-up round, so you can see what it looks like; a vacuum can also be carried to another floor there, or make a new map.

**A vacuum with a map of its own** (#954): `source` names the integration, `entity` the entity that holds the map, and `map` how it lies on the floor. Without `map` nothing is shown, because the integrations do not say their unit (millimetres are usual, `scale: 0.001`; Viomi differs).

| `source` | Integration | `entity` | Shows |
|---|---|---|---|
| `dreame` | [dreame-vacuum](https://github.com/Tasshack/dreame-vacuum) (Dreame, Mova, Xiaomi); its cameras need the cloud connection | its map camera | place, dock, rooms, no-go zones, virtual walls; the driven line from when the view opens |
| `xiaomi-map` | [Xiaomi Cloud Map Extractor](https://github.com/PiotrMachowski/Home-Assistant-custom-components-Xiaomi-Cloud-Map-Extractor) (Xiaomi, Roborock, Viomi, Roidmi) | its camera, with `vacuum_position`, `charger`, `path`, `goto_predicted_path`, `rooms`, `no_go_areas`, `walls` and `map_name` among its `attributes`, as many as you like | the same, with the whole driven line and the way it will take to a point |
| `valetudo` | [Valetudo](https://valetudo.cloud) | a sensor with its map, made as below | the same, with the rooms' real shapes, the whole driven line and the way it will take |

```yaml
      - {type: cylinder, kind: vacuum, name: Vacuum, at: [1.2, 3.4], r: 0.18, h: 0.1, entity: vacuum.robot,
         track: {source: dreame, entity: camera.robot_map, map: {offset: [2.1, 3.0], rotate: 90, scale: 0.001}}}
```

With `dreame` and `xiaomi-map` rooms are the boxes round them, square to the robot's map: neither integration gives their shape. Zones where only mopping is off are not drawn. Only the map's numbers reach the page, never the camera's picture or its address, and at most the newest 2000 points of a path.

Valetudo counts in centimetres from the top left corner of its map, so its `map` has `scale: 0.01` and `mirror: true`; `offset` is where that corner lies and `rotate` how the map is turned. Its own camera in Home Assistant holds the map inside a picture, which Studio does not read. A [RESTful sensor](https://www.home-assistant.io/integrations/rest/) in Home Assistant's `configuration.yaml` that asks the robot itself has it as numbers (add `username` and `password` when Valetudo asks for them):

```yaml
rest:
  - resource: http://ADDRESS-OF-THE-ROBOT/api/v2/robot/state/map
    scan_interval: 10
    sensor:
      - name: Robot map
        value_template: "map"
        json_attributes: [pixelSize, entities, layers]
```

```yaml
         track: {source: valetudo, entity: sensor.robot_map, map: {offset: [-20, 31], rotate: 90, scale: 0.01, mirror: true}}
```

The map is large, so leave `sensor.robot_map` out of Home Assistant's [recorder](https://www.home-assistant.io/integrations/recorder/).

**A vacuum that only tells where it is** (#955), through Home Assistant's own integrations: `source: roborock`, `ecovacs` or `roomba`. `entity` is the vacuum's own, and may be left out when the device has it. There are no rooms or no-go zones, and `map` is needed here too.

| `source` | How | Its own numbers |
|---|---|---|
| `roborock` | asked every half minute while it works and someone looks ([services that only answer](ha-connection.md)); Q7 models do not tell | millimetres, the dock near [25500, 25500]: `scale: 0.001` |
| `ecovacs` | asked in the same way; most models also tell where the dock is | millimetres are likely, not confirmed |
| `roomba` | the vacuum's `position`, on models that have it | millimetres from the dock, x the way it faces there: `scale: 0.001`, and `offset` is the dock |

The line goes straight from each place to the next, from when the view opens; with half a minute between them it is coarse. In its dock the vacuum is shown at the dock, or where the device stands when the robot does not tell. With several maps Roborock does not say which one it is on (`selected`, below, does): without `floors` it is shown on the device's floor, and with `floors` only when it has a single map.

**Several floors, and a map that was scanned again** (#957). A vacuum that is carried upstairs uses another map, and one that maps the home again gets new numbers. **Line up the robot's map** deals with both: it shows the map the robot uses now, asks which floor it is of (*The map is of*), and Done writes it beside the others.

```yaml
         track:
           source: dreame
           entity: camera.robot_map
           map: {offset: [5.6, 0.4], rotate: 90, scale: 0.001, signature: r3.1kq7x2z.8000x10000.-400x-4400, dock: [0, 0]}
           maps:
             Upstairs: {offset: [2, 1], scale: 0.001, signature: r3.1kq7x2z.10000x8000.-2000x-1000}
           floors: {Downstairs: ground, Upstairs: upper}
```

- `maps`: how each further map lies, by the robot's own name or id of it, with the same keys as `map`. `map` is then the one in `floors` that is not in `maps`. A vacuum that does not name its maps (Valetudo) has one a floor, found by its rooms.
- `signature` and `dock` in a map: what it is known by, its rooms with the box round them, and where the dock was, in the robot's own units. Lining up writes them; there is no need to write them by hand.
- `outside: true` in a map: the robot also drives where no room is drawn. Written when Live said that it drives outside every room and the map was then left as it was with Done.
- `selected`: the entity whose state is the name of the map in use, for a robot whose source does not say. For Roborock that is Home Assistant's own `select.<robot>_selected_map`; without it a Roborock with several maps in `floors` or `maps` is not followed.

The map is in doubt when its rooms or its size are others than when it was lined up, when the dock is more than 0.5 m from both where it was then and where it is drawn, or when the ten newest places (at least 25 cm apart) are more than 0.3 m outside every room of the floor. Then no line, room or zone is drawn: the robot stands in its dock with the reason on its tag, and Live, its Properties and Check the house say so and lead to **Line up the robot's map**, which also offers to lay the robot's rooms on the drawn rooms of the same names. A file that has only `map` without `signature` and `dock`, and no `maps`, is used as it is, unchecked, until its map is lined up again.

Any thing can also carry *(viewer)* `alert` (an entity) and `alert_text`, or `alert: {entity: text, ...}` for several: a red tag over it while the entity is on.

### Components

A **component** is a definition many things share (#222): change it once and every thing that uses it follows. The top-level `components:` map names them; furniture, devices, lamps, stairs, garden things (`site.outdoor`) and site features (`site.features`) use one with `component: <id>`, and railings use one inside their mapping (`railing: {component: <id>}`).

```yaml
components:
  fronts: {material: cabinet_green, worktop: worktop_oak, handle: bar}
  run: {like: fronts, type: kitchen, plinth: 0.12, units: [0.6, 0.4, 0.8, 0.6], upper: false, size: [null, 0.62]}
  wall_cabinet: {type: box, model: kitchenCabinetUpperDouble, z: 1.45, size: [1.2, 0.34, 0.7], frame: cabinet_green}
  picket: {type: fence, style: picket, height: 1.0, material: white}
floors:
  - furniture:
      - {type: kitchen, component: run, name: Kitchen run, at: [5.5, 4.54], rot: 180, size: [2.8]}
      - {type: island, component: fronts, name: Island, at: [5.5, 2.6], size: [1.8, 0.9], hob: true}
      - {type: box, component: wall_cabinet, name: Wall cabinet east, at: [6.4, 4.68], rot: 180, entity: binary_sensor.cabinet_door}
```

- A component holds any keys of the things that use it (materials, `model`, `size`, `z`, a kitchen's `units`, `plinth`, `counter`, a fence's `style` and `height` ...). It never holds where a thing is, who it is or what it is bound to: `at`, `rect`, `points`, `rot`, `name`, `id`, `entity`, `entity_down`, `sensor_doors`, `gates`, `ha`, `area`, `confirmed`, `guessed`, `provenance`, or a `lamp: light.x`. Those stay on each thing, so every instance keeps its own id and Home Assistant binding.
- A thing's own keys override its component's, key by key; `null` on the thing drops the component's key there (the builder's default). A mapping merges key by key; `size` merges place by place, so `size: [2.8]` on a thing gives its length and keeps the component's depth and height (`null` in a component's `size` leaves that place to the thing).
- `type` in a component says which type uses it; a thing of another type is refused. A thing still gives its own `type` (its id is made from it).
- `like: <component>` starts from another component of the house: its keys, then these.
- An unknown component, an unknown `like`, a cycle, a key a component may not hold or a thing of the wrong type is refused with its place (`components.run.like: a cycle: run → fronts → run`, `floors[0].furniture[1].component: 'run' is a kitchen component, not for a island`).
- **Lamps** (`type: lamp`) take a component for their fitting: `kind`, `z`, `color`, `watts`, `h`, `kelvin`, `lumens`, `beam`, `profile` ...; never `entity`, `entity_down`, `name`, `at`, `points`, `out` or `aim` (`lamps: [{entity: light.dining, component: pendant, at: [5.2, 2.5]}]`). **Devices** are things: a component of their `type` (a `speaker`, a `tv` ...) gives `kind`, `model`, `size`, materials; their entity and the viewer's entity keys (`remaining`, `status` ...) stay their own (a component may hold no value that is an entity id).
- **Stairs** (`type: stair`) take a component for their look: `material`, `under`, `under_material`, `railing`, `railing_material`, `well_rail`, `well_rail_height`, `well_rail_material`; never their geometry or place (`rect`, `up`, `z`, `rise`, `steps`, `flights`, `shape`, `turn`, `width`, `landing`, `well`).
- **Railings** (`type: railing`): `{style, height, material}` (a fence style, metres, a material), never `sides`, `gaps` or `side`. Used inside a railing mapping, with the mapping's own keys as overrides: a deck's or terrace's `railing: {component: steel, sides: [s]}`, a balcony's `railing: {component: steel, height: 1.1}`, a stair's `railing: {component: steel, side: right}` (the stair takes its `material` as `railing_material`, unless it gives one; its handrail stays 0.9 m) and a void's `guard: {component: steel}` (its `height` and `material`; a void's balustrade is always bars). A stair component may hold such a railing too (`oak_stair: {type: stair, material: oak, railing: {component: steel, side: right}}`).
- Ops: `component.add {id, type, like, keys: {...}}`, `component.set {id, keys}` (null removes a key; the result says how many things use it), `component.rename {id, to}` (every `component:` and `like:` follows), `component.delete {id, detach}` (refused while used; `detach: true` writes the component's keys into each thing, so the build stays the same), `component.use {id, items: [uid ...], reset}` (things follow it: furniture, devices, lamps, garden things and site features by uid, stairs as `ground.stairs[0]`; a railing component goes into the railing of each item: a deck's or terrace's uid, `upper.balconies[0]`, `ground.stairs[0]` (keeping its side), `upper.voids[0]`; their own keys stay as overrides, listed in the result, unless `reset: true` (all but `size`) or `reset: [key ...]` (just those) gives them back; `id: null` detaches them). `item.add` and `item.set` take `component` too; `item.add` takes the component's `type` when none is given. `lamp.add`, `lamp.set`, `device.add`, `device.set`, `stair.add` and `stair.set` take `component`; `stair.*`, `balcony.*` and `feature.*` take a railing mapping with a `component`, `void.*` a `guard` with one. Renaming or deleting a component follows every one of these, a component's own railing included; `detach` turns a railing back into what its place takes (a stair's side and `railing_material`, a void's `{height, material}`).

The house's own door and window styles (`opening_styles:`, see Walls) have the same ops: `opening_style.add`, `opening_style.set`, `opening_style.rename` (every opening's `style:`, every own style's `like:` and every `like:` follows), `opening_style.delete` (`detach: true`: openings take the style it was `like`, or none; an opening with a style of its own takes the deleted style's keys under its own) and `opening_style.use {id, openings: [ref ...], reset}` (openings follow a house or built-in style; one with a style of its own keeps its keys as overrides, listed in the result, unless `reset: true`; `id: null` turns each opening's style into one of its own with the same fields, so it looks the same).

`query <house> uses <id>` lists what uses a component or a door or window style (also a built-in one): each thing (its uid; a stair, balcony or void as `ground.stairs[0]`, with `.railing` or `.guard` for its railing; a component's own railing as `components.<id>.railing`) or opening (its ref, or its own id), the keys it overrides, and the definitions `like` it. `--json` for machines.

### Lamps

```yaml
lamps:
  - {entity: light.living_room_ceiling, kind: ceiling, at: [3.0, 2.3]}
  - {entity: light.kitchen_spots, kind: spots, points: [[7.2, 1.0], [8.6, 1.0]]}
  - {entity: light.desk_lamp, kind: table, at: [1.2, 7.6], z: 0.74}
  - {entity: light.porch, kind: lantern, at: [4.35, 8.17], out: n}
```

`entity` *(viewer)* is the light it follows. The kinds are `ceiling`, `spots`, `pendant`, `chandelier`, `crystal`, `floor`, `table`, `mushroom`, `ball`, `window`, `candles`, `wall`, `lantern`, `bollard`, `string` and `spot`. `wall` and `lantern` take `out`, the side they face. `candles` is an electric candle bridge on a sill at height `z` (default 0.9 m): `out` is the side the window faces, `n` the number of candles (default 7) and `w` the width (default 0.44 m). `bollard` puts garden post lights at `points`, standing on the garden level (`h`, default 0.75 m). `string` hangs festoon lights between `points` at height `z`. `string` takes `sag`, how far it hangs between the points (0.18 m). `spot` is a garden spike spotlight at `at` (`z` the ground, `h` its height, 0.22 m); it shines up unless `aim: [x, y, z]` (z up) says otherwise. A `wall` or `lantern` with `entity_down` is one fitting with two lights: `entity` lights its upper half and `entity_down` its lower (an up/down wall light). Every kind also takes `z`, `watts`, `color` (RGB, 0–1) and `name`; `mesh: false` gives only the light, no fitting (no `kind`; `points` are `[x, y, z]`, `light` is `POINT` or `SPOT`, and a SPOT takes `aim`).

Lighting design (G2, #257), all optional, for the `lighting` command and the viewer: `lumens` (each spot's flux), `kelvin` (colour temperature; the light's colour when `color` is not given), `beam` (a spot's full beam angle in degrees, at half intensity; the viewer's cone follows it) and `profile` (a built-in `downlight-36`, `downlight-60`, `wallwasher`, or a table `[[angle°, cd], ...]` ascending from the axis, rescaled to `lumens`). A recessed downlight is `kind: spots` (`spot` is the garden spike). `kind: strip` is an LED strip along `points` ([x, y]) at height `z` (default 0.1 m under the ceiling): `lm_m` lumens per metre, `dir` `down` (default), `up` (cove) or `out` (faces `out`: n, s, e, w). The viewer shows a glowing bar and up to 8 point lights along it. A strip whose parts are lights of their own in Home Assistant (WLED segments, Philips Hue gradient strips) takes `segments` *(viewer)*: `[light.a, light.b, light.c]` for equal parts from the first point, or `[{entity: light.a, from: 0, to: 0.4}, ...]` with `from` and `to` as shares (0 to 1) of its length; at most 32, not over each other. Each part of the bar, and the point lights in it, then shows its own light's colour, brightness and effect; `entity` stays the whole strip's light: while it is off all parts are dark, a tap switches it, and it lights what no segment covers. A segment Home Assistant has no state of is grey. What single LEDs show is not known to Home Assistant. In twin.json each part is a lamp of its own with `main`, the strip's light. In the lux calculation walls and closed doors block light; windows (sill to head), open passages and doors drawn `open` pass it.

`lamp.add` and `lamp.set` take all of these: `color`, `sag`, `entity_down`, `aim`, `h`, `light`, `mesh: false` (null removes it again, and then needs a `kind`) and 3-D `points`.

A lamp's uid is `<floor>:lamp:<name>`, its name by default the entity without its domain (`hall` for `light.hall`).

`component: <id>` gives a lamp a shared fitting (a `type: lamp` component: `kind`, `z`, `color`, `watts`, light keys); its `entity`, `name`, `at`, `points`, `out` and `aim` stay its own (#222, see Components). `lamp.add` still needs a `kind` (it may be the component's).

### Sensors and power *(viewer)*

```yaml
motion: [{entity: binary_sensor.hallway_motion, room: hall}]        # the room's floor glows
leaks:  [{entity: binary_sensor.bathroom_leak, at: [9.3, 6.4]}]     # a puddle while wet
power:  [{sensor: sensor.washer_power, label: Washer, kind: appliance, at: [9.6, 7.55, 0.9]}]
```

A motion entry may say what it can see, for the sensor coverage planner: `kind: pir|mmwave|presence` (default `pir`), `fov` (degrees, up to 360), `range` (metres, up to 100) and `facing` (degrees counter-clockwise from east; default: the middle of its room). A device of `kind: camera` takes `fov`, `range` and a numeric `facing` the same way (without one, its `rot`, where rot 0 faces north and turns counter-clockwise like every item, so facing = 90 + rot; `facing: n|s|e|w` still only turns a model). None of these go into the Home Assistant export.

A device or garden thing of `kind: camera` (a doorbell too) also takes *(viewer)* `detect` (#969): the entity that is on while it sees something, `detect: binary_sensor.door_motion`, or `detect: {binary_sensor.door_person: person, binary_sensor.door_motion: motion}` for several with a text each. While one is on, the viewer fills what the camera sees on the ground and writes the text over it. With `entity: camera.…`, a tap on it opens a box with its picture ([ha-connection.md](ha-connection.md#camera-pictures)). `twin.json` `cameras` has where each stands, its `entity`, the outline of what it sees (`fan`) and `detect`; a house with no camera has no such key. A shared house has none.

A motion entry of a presence radar (LD2450, Everything Presence Pro and the like) also takes *(viewer)* `targets` and `zones` (#967), and then needs its own `at` and `facing`: a direction is never guessed.

- `targets: [{x: sensor.radar_target_1_x, y: sensor.radar_target_1_y}]`, at most 10: the two sensors of each person it follows. y is straight out from the radar and x to its right (minus is to its left), so a radar at `[2, 0]` with `facing: 90` that says x 500 mm and y 2000 mm sees somebody at `[2.5, 2.0]`. Their unit is each sensor's own `unit_of_measurement` (mm, cm, m, in, ft); without a length unit nobody is shown. 0, 0 is nobody.
- `zones: [{rect: [-1, 0.5, 1, 2], entity: binary_sensor.sofa_zone}]`, at most 10: rectangles in metres measured the same way, drawn as outlines that light while `entity` is on (or, for a sensor that counts, over 0).

`people:` at the top of the file says who is followed to a room by Bluetooth (Bermuda, ESPresense): `people: [{entity: person.anna, where: sensor.anna_phone_area}]`, at most 20. `where` is the sensor whose state is an area or a room; `entity`, a person or device tracker, may be left out for a tag. The room is found by its `area`, the area's name in Home Assistant, its `key` or its `name`; a name that two rooms share shows nobody.

The file has names of sensors and zones only. Where people are comes from the states of the moment, is shown in the viewer's `people` layer (docs/viewer-contract.md) and is written nowhere. `check` says what is wrong in them.

Each `power` item is a consumer in the power-flow overlay, with a line from the fuse box (`grid`) to it. Its `label` is the short text shown beside it in the plan and in the viewer (twin.json `power[].label`; the entity when none). Set it with `sensor.add` / `sensor.set` `label` (null removes). `kind` sets its colour: `heat`, `water`, `car`, `appliance` or `cold`.

### Installation history (`installs`)

Task #319. The place in the model (a ceiling lamp point, a wall socket, a thermostat spot) is the identity; the device in
that place and its Home Assistant entity change over time. Any element that binds an `entity` (a lamp, a device, a door
or opening, a motion or leak sensor, a gate, a roof window, solar panels) may carry an `installs:` list:

```yaml
lamps:
  - name: hall
    kind: ceiling
    at: [3, 2]
    installs:
      - {entity: light.hall, to: 2026-03-02}                                     # installed before the history was kept
      - {entity: light.hall_2, device: Hue E27, from: 2026-03-02, note: new bulb, confirmed: false}
```

| Key | |
|---|---|
| `entity` | the entity of that device (required) |
| `device` | the HA device id or a free name, optional |
| `from`, `to` | `YYYY-MM-DD`, `YYYY-MM` or `YYYY`: installed and removed. No `from`: not known. No `to`: still there. `to: unknown`: removed, date not known |
| `note` | free text |
| `confirmed` | `false`: a replacement waiting for confirmation. Default `true` |

**The current binding is the latest confirmed entry without `to`.** It is what the element's `entity` holds; the
commands keep the two in step, and when they disagree the history wins. An unconfirmed replacement is no binding: until it
is confirmed the place is bound to **nothing** (the replacement closed the old device, which is gone). So the twin has no
light there, the live stream does not follow either entity, and live controls (`controllableEntities`) refuse both: live
controls only ever target a confirmed replacement. Past entries are history only: they are no bindings anywhere (entity
picker, drift, live, controls). An element with only `entity:` works as before.

```
home-studio replace <house> ground:lamp:hall --entity light.hall_2 [--date 2026-03-02] [--note "new bulb"] [--device D]
home-studio confirm <house> ground:lamp:hall      # with no quantities: confirms the waiting replacement
home-studio history <house> ground:lamp:hall [--json]
```

`replace` sets `to` (default today) on the current install and adds the new one with `confirmed: false`; a second
`replace` before `confirm` drops the waiting one. A lamp with neither `id` nor `name` gets the `name` its uid came
from, so the place keeps its uid when the entity changes. The element is a uid or a place in the file
(`ground.lamps[0]`; an opening's binding is on its `door:`). The same edits are `install.replace` and `install.confirm`
in `src/core/ops/install.ts` (`installCommand`, `INSTALL_COMMANDS`) for the editor's command layer.

twin.json carries `installs: [{uid, src, entity, pending, since, replaced, history}]` for every element with a history,
so the dashboard can show "bulb replaced 2026-03-02". `drift` and `ha sync` suggest a replacement when a bound entity
disappears and one new entity of the same domain (and device class) appears in the same HA area: a `removed` finding
gets `replacement`, `driftProposals` a `replace` command and the registry reconciliation a `replace` proposal. They are
suggestions; nothing applies them.

### Electrical

Switches, outlets and other low-voltage points sit on a wall like its openings, in the wall's `electrical:` list; the fuse box's circuits are the top-level `circuits:`. Circuits say what is wired together, apart from any Home Assistant binding (a point's optional `entity` stays separate).

```yaml
walls:
  - from: [0, 0]
    to: [8, 0]
    outer: true
    out: s
    electrical:
      - {id: sw-hall, type: switch, offset: 2.4, gang: 2}             # 1.0 m high by default
      - {id: o-porch, type: outlet, offset: 0.6, outdoor: true}       # IP44, on the outside face
      - {id: o-kitchen, type: outlet, offset: 6.6, gang: 2, usb: true, height: 1.1}
      - {id: sw-kitchen, type: switch, offset: 7.2, dimmer: true, side: n}
circuits:
  - {id: W1, name: Living room, fuse: 10, rcd: true, phase: L1, points: [o-kitchen, sw-kitchen], lamps: [living_ceiling],
     switches: {sw-hall: [living_ceiling, porch]}}
```

| Key | Meaning |
|---|---|
| `type` | `switch`, `outlet`, `sensor`, `data` (network point), `tv` (TV/antenna) or `thermostat` |
| `offset` | metres along the wall from its `from` point to the point's middle (as an opening's offset, so it moves with the wall) |
| `height` | the middle's mounting height above the floor; default switch 1.0, outlet, data and TV 0.2, thermostat 1.5, sensor 2.2 |
| `side` | the face: `left`/`right` seen from `from`, or `n`/`s`/`e`/`w`. Default the inside (away from the wall's `out`), or the outside for an outdoor outlet; `left` on a wall without `out` |
| `gang` | 1 or 2: a 1- or 2-gang switch, a single or double outlet, a single or double data point |
| `dimmer`, `usb`, `outdoor` | a dimmer switch; an outlet with USB; an outdoor (IP44) outlet |
| `id` | a stable name, unique in the house; circuits list points by it. Default: its place, `ground.walls[3].electrical[0]` |
| `name`, `entity` | optional; `entity` *(viewer)* is a Home Assistant binding, unrelated to the circuit |

A circuit is `{id, name, fuse (A), rcd: true|false, phase, points: [point ids], lamps: [lamps], switches: {switch id: [lamps it works]}}`. A lamp is named by its uid (`ground:lamp:hall`), its name or its entity (`light.hall` or `hall`). A switch listed under a circuit's `switches` counts as on that circuit.

The builder puts a small plate on the wall face for each point (a node with extras `{role: electrical, uid, src, electrical: <type>}`), and twin.json gets `electrical: {points: [{id, type, floor, at, normal, height, circuit, ...}], circuits: [{id, name, fuse, rcd, phase}]}`.

Edit them with the commands `electrical.add|set|delete` (`add` also takes the point's `entity`; a point by `id` or place; `set` with `wall` moves it; deleting also takes it out of the circuits), `circuit.add|set|delete`, `circuit.assign {circuit, points, lamps}` and `circuit.link|unlink {switch, lamps}`.

`home-studio electrical <house> [--max-points 10] [--json]` lists each circuit's points, lamps and switch links and warns: `no_circuit` (a switch, outlet or thermostat on no circuit; data, TV and sensors are low voltage and need none), `too_many_points`, `outdoor_no_rcd`, `unknown_point`, `unknown_lamp`, `two_circuits`, `not_a_switch`. `home-studio drawing <house> --electrical --floor F --out plan.pdf` draws the electrical plan: a symbol per point with its circuit id and mounting height in mm, a luminaire at each lamp, dashed arcs from each switch to its lamps, the fuse box (`grid.at`) and a legend of the symbols and circuits (id, name, fuse, RCD, phase, counts). Colour marks each circuit, and its id is written beside every symbol.
`home-studio drawings` adds such an electrical page for each floor with points or lamps, after the floor pages, when the house has any electrical points or circuits (`--no-electrical` leaves them out; `DrawingSetOptions.electrical`).

## Hidden runs (`hidden`, #268)

On a floor: what is inside or behind its walls, floor and ceiling. It is not drawn in the model; the editor's **In the walls** layer and `hidden at` read it.

```yaml
floors:
  - id: ground
    hidden:
      - {id: wire-1, kind: wire, in_wall: {wall: w-north, points: [[1.2, 2.4], [1.2, 1.1], [2, 1.1]], depth: 0.04, side: left}, guessed: all}
      - {id: stud-1, kind: stud, in_wall: {wall: w-north, along: 2.0}, size: 0.045}
      - {id: loop-1, kind: heating, path: [[1, 1], [1, 4], [5, 4]], z: 0.1, size: 0.016}
```

- `kind`: `wire`, `pipe`, `heating`, `drain`, `stud`, `insulation`. `id` is unique in the house.
- Either `path` (plan points) or `in_wall`. In a wall: `along` (metres from the wall's start, one number or `[from, to]`) with `z`, or `points` `[[along, height], ...]` for a run bent in the wall's plane (the span and, without `z`, the height range follow from them).
- `z`: metres above the floor, a number or `[low, high]`. Without it a run in a wall goes the whole height.
- `in_wall.depth`: metres from the face named by `side` (`left` or `right`, seen from the wall's `from` towards its `to`). Without `side` the face is not noted and the editor says so.
- `size`: diameter or width. `confirmed` / `guessed`: `position`, `depth`, `size` or `all`. `note`: kept in the house file; private notes and photos go in the records file under the run's id.
- The runs follow what moves. `building.move` and `building.turn` take them along (a building with its own place keeps its coordinates); `building.copy`, `building.import` and `building.refresh` bring them with ids of their own. `group.move` moves a `path` that lies wholly in the walls and rooms that move as they are (every run when all the floor's walls move), and `structure.mirror` in place mirrors such a path and swaps `side`. A `path` only partly in them stays and is named (`runs_left`). `floor.copy`, `group.copy` and a mirrored copy bring no runs.
- A run in a wall stays with the wall. `wall.split` gives each part to the wall it is now in and divides a run that crosses the cut (the further part gets a new id, `wire-1_2`). A trimmed or shortened wall keeps each run at its place in the plan; what no longer has wall under it becomes a `path` there (`runs_off`; a bent run keeps its height range as `z`, and its shape in `note`). `wall.delete` removes the wall's runs with it (`runs_removed`).
- `confirmed` holds in every edit: changing a confirmed `position`, `depth` or `size` needs `unlock`, and `building.refresh` keeps it as it is here and lists it in `conflicts`.
- `hidden_export: true` (top level) lets `twin.json` carry the runs, without notes. Nothing else exports them.

## Materials

You can name a material by its id, or give a plain `#rrggbb` colour. Patterns (planks, tiles, brick, roof tiles, boards …) are drawn on the patterned materials. Give one of them your own colour under `materials:` and the pattern takes that colour, for example red brick. A material of your own can take another one's pattern and weather (`like`), or name them (`pattern`, `cover`):

```yaml
materials:
  brick: {color: "#b0634c"}                                  # all brick red
  garden_wall: {name: Garden wall, like: brick, color: "#8a8178"}
  oak_deck: {name: Oak deck, color: "#a77b52", pattern: decking, cover: paved}
```

Edit them with the commands `material.add`, `material.set` and `material.delete` (`delete` is refused while anything uses the material, unless `replace_with` names another material or `#rrggbb`), or in the editor's Materials tab (This house: Edit, Copy, Delete). Every material of your own needs a `color`. `pattern` is one of the patterned materials below (by id); `scale` makes the pattern larger (2) or smaller (0.5) than its real size, default 1 (the editor draws it; the Home Assistant card does not yet); `cover` is how snow, frost and rain show on it: `grass`, `leaf`, `roof` or `paved`.

`paint: {vendor, code, name, ncs}` says which paint maker's colour the material is (`vendor` lowercase letters, digits and `_`, `code` text, `name` and `ncs` optional). It is a label only: `color` stays required and is what renders, so the house looks the same without any palette. The GLB material carries it in its `extras` (`paint_vendor`, `paint_code`, `paint_name`, `paint_ncs`). Houses without `paint` export byte-identical files. `material.set` with `paint: null` removes it.

```yaml
materials:
  facade_paint: {name: Facade, color: "#e9e6dc", paint: {vendor: jotun, code: "0000", name: Example, ncs: "S 0502-Y"}}
```

**Catalogue (#256).** `kind` (one of `paint`, `tile`, `wood`, `laminate`, `stone`, `brick`, `concrete`, `plaster`, `metal`, `glass`, `fabric`, `carpet`, `roofing`, `cladding`, `ground`, `plant`, `other`; inferred from `paint`, `pattern` or `like` when left out) and `tags: [words]` are for search only and change nothing that renders. The top-level `material_favourites: [id ...]` lists starred materials (the command `material.favourite {id, on}`; deleting a material unstars it). `home-studio materials <house>` lists and searches the catalogue (`--search`, `--kind`, `--vendor`, `--code`, `--color #hex`, `--tag`, `--favourites`, `--used`), `--usage ID` gives the rooms with their floor and wall areas (net of openings) and every place in the file, and `--swatch ID -o f.png|f.svg` draws a piece at real scale (`--size 1x1` m, `--ppm`, `--angle` for the grain, `--tile`, `--grout width,#hex`).

`paint {target, part, material, reach, side, at, room, fixed, preview}` (#1004) paints walls, floors, ceilings, furniture, doors, stairs and roofs, part by part: this one, the whole room or all like it, and back to the original with `material: null`. It writes the keys described in this document on the things themselves. What counts as alike is in docs/agent-guide.md, Painting.

`material.replace {from, to, scope, surfaces, preview}` puts `to` where `from` is the finish of wall faces (finish, bands, the wall's colour; with a house or floor scope also façade and plinth), room floors and rooms' ceilings. `from` is an id, `#rrggbb` or `{vendor, code}`; only exact matches change, so two paints with the same name and different codes stay apart: the result's `skipped` lists each lookalike and why. `scope` is `house` (default), `{floor}` (`"floor:id"`) or `{rooms: [key or name]}` (`"rooms:a,b"`); in a room scope a wall whose colour also shows in another room keeps it and the faces in scope get a finish of their own, and a face shared with a room outside the scope is skipped. `surfaces`: `walls`, `floors`, `ceilings` or `all`. `preview: true` returns the changes without writing. One undo step.

| Group | Materials |
|---|---|
| Floors | `wood_floor`, `herringbone`, `floor_tiles`, `stone_tiles`, `wall_tiles` |
| Façades and roofs | `brick`, `panel_white`, `boards`, `boards_black`, `garage_panel`, `roof_tiles`, `roof_seam` (black standing-seam metal) |
| Outside | `decking`, `decking_grey`, `pavers`, `slabs`, `gravel`, `grass`, `lawn`, `fence`, `lattice` |

Plain colours: `wall`, `render`, `concrete`, `carpet`, `oak`, `walnut`, `white`, `black`, `grey`, `steel`, `brass`, `fabric`, `fabric_light`, `fabric_warm`, `cushion`, `bedding`, `rug`, `cabinet`, `worktop`, `plant`, `pot`, `shade`, `porcelain`, `leaves`, `hedge`, `trunk`, `water`, `asphalt`, `plinth`, `conifer`, `birch_bark`, `pine_needles`, `pine_bark`, `pine_bark_grey`, `soil`, `bark_mulch`, `stone`, `roof_metal`, `timber`, `shrub_dark`, `shrub_red`, `grass_tall`, `door`, `door_inner`, `door_dark`, `chimney`. Window frames use `frame`; give it a colour under `materials:` for black frames. The list is in `src/geom/materials.ts`.

## Prices

Optional top-level `prices:` (#587) gives `home-studio quantities` unit prices, waste and pack sizes. Nothing in the build or export reads it; a house without it gets the quantities only.

```yaml
prices:
  currency: EUR
  coverage: 10            # default paint coverage, m² per litre per coat
  coats: 2                # default coats
  materials:              # material id -> price, for room floors, wall faces and ceilings
    oak: {price: 40, unit: m2, waste: 10, pack: 2.2}
    wall_white: {name: Wall paint, price: 30, unit: l, pack: 5}
  ceiling: {price: 25, unit: l, coverage: 12, coats: 1}
  skirting: {price: 3, unit: m, pack: 2.4, waste: 5}
  corner_boards: {price: 4, unit: m, waste: 10}     # boards on the façade's corners
  items: {sofa: {price: 500}}     # furniture, device and lamp types, by `type`
```

An entry is `{price, unit, waste, pack, coverage, coats, name}`: `price` per `unit` (`m2` default for surfaces, `m` for skirting and corner boards, `pcs` for items, or `l` for paint, which needs a `coverage`, here or at the top: litres = area × coats ÷ coverage); `waste` is per cent extra; `pack` is the shop's pack size in `unit`; `name` is the label in the output. Money has no unit conversion: prices are in the units written here whatever `--display-units` shows.

What is measured per room: the floor (`floor` material, the room's area), each wall finish's area on the faces looking into the room (finish, bands and the wall's colour; openings cut out), the ceiling (under its own material when it has one, with that material's price or else the price of `ceiling`; its area follows a slope and leaves out stairs and voids in the floor above and roof windows), skirting (the wall length along the room, broken at doors and openings that reach the floor) and furniture, devices and lamps by type (placed in the room that holds their `at` or the middle of their `rect`; others are under "(outside rooms)", as are the façade's corner boards, in metres per material and width). `home-studio quantities <house> [--room R] [--alternative A[,B]] [--shopping] [--json|--csv]` prints them with the cost of each line and room; `--shopping` groups the whole house (or the `--room`s) by material or product, adds waste and rounds up to whole packs. `--alternative` reads `<house>.alts/A.yaml` as it was made, with its own `prices:`; `base` is the house. A line without a price shows only its quantity.

## Models

A piece of furniture can be described as measured parts and kept in the house file, by hand or by an AI. A thing uses it with `model: house:<id>`. It is data only: nothing in it is run and it names no file or address.

```yaml
house: Example
models:
  side-table:
    name: Side table
    category: Living
    size: [0.5, 0.5, 0.55]                                   # width, depth, height
    materials:
      oak: {color: "#b08d62", role: frame}
      black: {color: "#222426", role: metal, rough: 0.5}
    parts:
      - {shape: cylinder, material: oak, at: [0, 0, 0.52], size: [0.5, 0.5, 0.03]}
      - {shape: cylinder, material: black, at: [0.15, 0.15, 0], size: [0.03, 0.03, 0.52], mirror: xy}
floors:
  - id: ground
    z: 0
    walls: [[0, 0, 4, 0]]
    furniture:
      - {type: box, model: "house:side-table", at: [2, 1], size: [0.5, 0.5, 0.55]}
```

Metres; x is the width, y the depth, z up. The piece stands on z = 0, centred on x = 0 and y = 0, and its front faces +y. `category` is one of Living, Dining, Office, Bedroom, Kitchen, Bathroom, Outdoor, Lighting, Storage, Other; `note` (optional) says what it is or what was assumed.

Each material has a `color` (`#rrggbb`), a `role` (`frame`, `frame_dark`, `fabric`, `fabric_dark`, `soft`, `metal`, `soft_metal`, `dark`, `glass`, `plant`, `lamp`) and optionally `rough` and `metal` (0 to 1). Every part has a `shape`, a `material` (a key of the model's `materials`) and `at`, the middle of its underside:

| `shape` | Its own keys |
|---|---|
| `box` | `size: [w, d, h]`; `round`: the radius of its edges |
| `cylinder` | `size`; `top`: the top's width as a share of the bottom's (a tapered leg; `0` a cone) |
| `ellipsoid` | `size` |
| `turned` | `profile: [[radius, height], ...]` from the bottom up, as turned on a lathe |
| `panel` | `plane` (`xy`, `xz` or `yz`), `points: [[a, b], ...]` (a simple outline, concave too, relative to `at`) and `thick`. The thickness is centred on `at`, so a 4 cm top whose upper face is at 0.74 has `at` z 0.72 |

Any part may also have `rot: [x, y, z]` (degrees, about x, then y, then z, round the part's own middle), `repeat: {count, step: [x, y, z]}` and `mirror` (`x`, `y` or `xy`: also on the other side of x = 0, of y = 0, or both). At most 80 parts (400 after repeat and mirror), 12 materials, 64 points in an outline, 12 m a side.

The thing is stretched from the model's `size` to its own `size`. The model's colours are kept unless the thing paints a role (`material` for the main part, or `frame`, `fabric`, `soft`, `metal`, `legs`, `lamp` ...); `keep_materials: false` paints every role as for library models. `lamp: light.x` makes the `lamp` parts glow. A house model cannot yet say where its light is, as a library lamp can (its `light` points, `docs/library-house-models.md`): a light in it shines from the place written in the lamp. Ids are lowercase letters, digits and `-`. A model that is missing or not valid is drawn as a magenta box, `check` warns and `check --strict` fails.

Commands: `model.add {id, spec}`, `model.set {id, spec}`, `model.rename {id, name}` (the display name) and `model.remove {id}` (refused while something uses it). `item.add`, `item.set` and `item.replace` take `model: house:<id>` and use its size when none is given.

## Confirmed and guessed measurements

Any wall (the mapping form), opening, floor, room, furniture, device, lamp, outdoor thing or garden feature can say how sure the file is of its measurements (#362):

```yaml
walls:
  - {from: [0, 0], to: [6.2, 0], id: w-south, confirmed: [length, height]}   # the owner measured these
  - {from: [6.2, 0], to: [6.2, 4], guessed: all}                            # traced from a photo
floors:
  - {id: ground, z: 0, height: 2.5, confirmed: [height]}
```

`confirmed` lists what a person measured or confirmed: it is the truth, and an edit that changes it (directly or through a joined wall, a moved end, a changed default …) is refused unless the batch unlocks it. `guessed` lists rough estimates, expected to be corrected. A quantity in neither list is unmarked. Either key is `all` or a list; a quantity is never in both. Leaving both out changes nothing (files without them are read exactly as before).

| Element | Quantities |
|---|---|
| wall | `length`, `height` (its `top`, else the floor's height), `thickness`, `position` (both ends), `angle` |
| opening | `width`, `height` (head − sill; a door's leaf height), `sill`, `offset` (along the wall from `from`) |
| floor | `z`, `height` |
| room | `size` (width and depth), `area` (named by its key, `floor/key` or its `id`); shown inside the walls, protected as the stored outline |
| item (furniture, devices, lamps, `site.outdoor`) | `size`, `position` (its `at`/`rect` centre and `z`), `rot` |
| garden feature (`site.features`) | `position` (its points), `width`, `height` |

Edit ops: `confirm`, `guess`, `unmark` (`{"op":"confirm","id":"w-south","quantities":["length"]}`; confirming a wall or opening without an `id` gives it one, a short-form wall becomes a mapping) and `unlock` (`{"op":"unlock","quantities":["w-south:length"],"reconfirm":true}`: for the whole batch; the changed quantity becomes unmarked, or stays confirmed with its new value with `reconfirm`). Taking the mark off a confirmed quantity (`guess`, `unmark`) needs the same unlock. Deleting an element is allowed; the edit's `changes` lists the confirmed quantities that went with it (`{"op":"certainty","deleted":[…]}`). A copy (`item.copy`, `group.copy`) is unmarked. CLI: `certainty <house>` (what is confirmed, guessed, and what to measure next), `confirm|guess|unmark <house> <id> <q,q|all>`, `edit --unlock id:qty [--reconfirm]`. `measure apply` marks what a manual or laser reading settled as confirmed. See docs/agent-guide.md, "Certainty".

### Provenance (#317)

`provenance:` says where a quantity's value comes from, next to the marks above (same elements, same quantity names): a kind, or a mapping with `kind` and optional `source` (text) and `date` (`YYYY-MM-DD`).

```yaml
walls:
  - {from: [0, 0], to: [6.2, 0], id: w-south, confirmed: [length], provenance: {length: {kind: measured, source: "laser", date: 2026-05-01}, height: specified}}
```

| Kind | Meaning |
|---|---|
| `measured` | taken with a tape, laser or scan on site |
| `imported` | came in through a capture or plan import (`source` is the file) |
| `specified` | read from a drawing or spec |
| `estimated` | drawn by eye; the default for a quantity with no entry (also what `guessed` says) |
| `calculated` | derived from other values (a room's `area`: the default for it) |
| `confirmed` | the owner checked it on site (what `confirmed:` says) |
| `live` | read from Home Assistant |

`provenance` never protects a value: only `confirmed:` does (the edit guard). A quantity in `confirmed:` reads as `confirmed`, or as the `measured`/`specified`/`live` kind its entry names. Edit: `confirm`, `guess` and `unmark` take `provenance` (kind, or `null` to remove), `source` and `date`. Copies drop it. Capture import marks what it writes `imported` with the file as `source`. `home-studio confidence <house> [--floor F] [--top N] [--json]` reports the share of wall lengths, wall heights and opening widths/heights that are confirmed or measured (verified), imported/specified/live (sourced) or estimated, per floor and overall, each percentage with its denominator ("12 of 30 wall lengths, counting outer and inner walls with length > 0.3 m …"), and lists the longest unverified walls and the rooms whose boundary rests on them. Code: `provenanceOf` in `src/core/provenance.ts` (for the editor), `confidenceReport` in `src/core/confidence.ts`.

## Alternative files (`<house>.alts/<name>.yaml`)

Kept beside the house, never in it: `name`, `created`, `base: {revision, text}` (the house it starts from) and either
`ops` (edit ops replayed on the base) or `text` (a whole house). A design of one detached building (#607) also has
`building: <name>`; it may change only that building's floors, the roofs on them, its `buildings:` entry and add
definitions it needs. `restore: true` marks a building's kept present state (`<building>-before-<date>`). Its `buildings:`
entries are merged one by one, by name.

`title` is the name a person gave it when that cannot be the file name. `copy: true` (made by **Keep the house as an
alternative…**) is a whole copy of the house in `base.text`: choosing it gives that house back, whatever was edited since.
Without `copy`, the alternative is a change set: `alt create --text`, **New alternative…** and editing in the editor
(#842) store the edited house as `text` against the unchanged `base`, so choosing it three-way merges base → text into the
house as it is then, and what was edited in the house meanwhile stays. Editing an alternative replaces its `ops` with
`text` (none when it equals the base) and drops `adopted`; a whole copy stays a whole copy. `alt rename` changes only
`title`; `alt duplicate` copies base and changes under a new name.

**A look only (#855).** `look:` is a list of changes to colours, materials and furniture pieces, in place of `ops` or `text`
(and never with `building` or `copy`). An empty list is a look that changes nothing yet.

```yaml
name: warm
created: 2026-01-01T10:00:00.000Z
base: {revision: ..., text: ...}      # the house it was made on: how a thing without an id is found again
look:
  - {id: main/walls/w-e, set: {finish.w: "#884422"}}             # colours and materials by key, a dot for one inside another
  - {id: main/rooms/studio, name: Studio, unset: [floor]}        # back to the default
  - {id: main/furniture/table, of: table, set: {material: oak}}  # `of`: only while it is still that piece
  - {id: main/furniture/sofa, name: Sofa, piece: {type: armchair, size: [0.9, 0.9, 0.8]}}   # another piece in its place
  - {id: main/furniture/rug, add: {type: rug, at: [3, 2], size: [2, 1.4]}}                  # one of its own
  - {id: main/furniture/chair-2, name: Chair, remove: true}      # left out
  - {id: materials/rust, add: {color: "#aa4411"}}                # a material it needs
```

Each change has an `id` and one of `set`/`unset`, `piece`, `add` and `remove`. It is always put on the house as it is now, so
walls, ground and places changed since never conflict. A piece in the place of another stands where that one stands and keeps
its name, Home Assistant link and marks. What cannot be put on is left out and named, and stays in the file: the thing is
gone, it is another piece now, it would change a confirmed measurement, it is linked to Home Assistant (left-out pieces), the
house has another definition by that id, or it is not something a look may change (places, measurements, links, also when
written by hand). Code: `src/core/look.ts`. Older alternative files are unchanged and stay as they are until edited.

## Renovation phases

The house file has no `phase:` key. A renovation is an alternative (`alt create`, kept beside the house, never in it): the
file as it stands is the existing state, the alternative is the proposed one, and phases follow from the difference —
removed walls, openings, rooms and items are demolished, added ones new, changed ones both. Nothing in the house file,
its build or its Home Assistant bindings changes until the alternative is adopted. See `renovation` and
`drawing --phase` in docs/agent-guide.md.

### Physical timeline (Q6, #328)

The house file is the present. Its dated history and future come from three places, nothing guessed:

```yaml
timeline:
  built: 1974                                   # original construction: YYYY, YYYY-MM or YYYY-MM-DD
  events:
    - {date: 2010-04, note: kitchen refitted}   # a change known only as a note (no geometry)
```

- An alternative (`<house>.alts/<name>.yaml`) goes on the timeline with `status` and a date: `status: done` with
  `date` (built then, and already adopted into the house file), or `status: scheduled|approved|proposed` with
  `planned`. An alternative without `status` is a design idea, not on the timeline.
  `home-studio timeline <house> mark <alt> --status done --date 2019-05` (or `--planned 2031-04`) sets them;
  `home-studio timeline <house> built 1974` sets `timeline.built`.
- `installs:` histories (#319) say which device was in each place when.

`houseAt(text, phases, at)` (`src/core/timeline.ts`) is the house at the end of `at`: every done alternative dated after
it taken back (its change merged back, alt -> base, latest first), each place's device then installed made current, and
every future phase planned by then taken on in date order. What it cannot know it lists in `unknowns` and does not
invent: a done change edited again later (the reconstruction stops there), a note-only event after `at`, a place
with no device recorded yet, a phase that conflicts, a done alternative without a date. Anything not recorded is
assumed to have stood since `built`. Every element a future phase adds is tagged by its mark id (`tags`: phase, status,
planned); the ones only `proposed` (not approved or scheduled) are also in `proposals`, which `drawing` draws dashed
and pale (`phase.proposals`, `data-proposal="1"`). Nothing is written: the house file, its build and what is published
stay byte-identical.

```
home-studio timeline <house> [--json]                                   # events, oldest first
home-studio timeline <house> --at 2031-06 [-o plan.svg|png|glb] [--floor F] [--json]
```

## Where things are: `src`

Every wall, door, room, stair and movable thing in the built model knows where it comes from in the house file, as a short path: `ground.walls[3]` (the fourth wall of the floor with id `ground`), `ground.walls[3].openings[0]`, `ground.rooms[1]`, `ground.furniture[4]`, `site.outdoor[2]`, `site.features[1]` (`site.features[1].gates[0]`), `roof.roofs[0]` (a roof on the roof level `roof`; `site.roofs[0]` in an older file). The editor finds the lines to change by it.

## Changes from the ha-home-studio house file

- `format: 1` at the top (optional; a file without it is format 1).
- Several roofs, each over its own rectangle and floor, on the roof level (the last entry of `floors`, `kind: roof`), and the `shed` type, `rect`, `floor`, `eave`, `gutters`, `low` and `name` keys. ha-home-studio's single `site.roof` (and home-studio's older `site.roofs`) is read as the roof level; `home-studio migrate` rewrites it.
- A wall face's `finish` can be a list with bands (`{material, z, offset, width}`); `left`/`right` finishes on walls at an angle are built (ha-home-studio left them out).
- Stairs: `z`, `shape` (`straight`, `l`, `u`), `turn`, `width` and `landing`; `railing` (`left`, `right`, `both`, `none`) and `railing_material`.
- Openings: `shape` (`round`, `hex`, `arch` with `rise`, `polygon` with `points`).
- Roofs: `overhang: {eaves, gables}`, `fascia`, `barge`, `ridge_cap`, `gable_facade`, `against`, `joins` and `dormers`.
- `site.card` is not read any more: home-studio works out the site values the viewer needs itself (or takes `site.center`, `site.outdoor_center`, `site.lift` and `site.rain`; `convert` moves `site.card.roof` to `site.rain`). A file that still has it loads, with a warning.
- The top-level `twin:` is passed through to the viewer as it was.
- A thing's `model:` can be `lib:<id>`, a model from home-studio's model library.
- `type: import` entries still load, until the converter has turned them into proper entries.

### Element information

A floor, room, wall, opening (including a door or window) or movable item may carry an optional `info` mapping. The editor stores notes as text, properties as named text values and links as named HTTP or HTTPS addresses. `private: true` marks what is written about the part as private: the house handbook leaves its notes (and the part's `note` keys and install notes) out of a contractor copy always, and out of the owner's copy unless private details are asked for. These annotations do not create Home Assistant bindings or change geometry.

```yaml
info:
  notes: Keep the spare hinges.
  private: true
  properties: {Maker: Example, Model: "0042"}
  links: {Manual: "https://example.org/manual"}
```
