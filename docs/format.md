# The house file (format 1)

A house is one YAML (or JSON) file, `house.yaml`. home-studio builds it into a 3D model: in the editor in the browser, or on the command line. The editor writes your changes back into the same file and keeps its comments, key order and layout: only the lines an edit touches change.

Format 1 is a superset of the ha-house3d house file, so a house written for ha-house3d loads unchanged. What is new is listed under [Changes from the ha-house3d house file](#changes-from-the-ha-house3d-house-file).

Editors that read JSON Schema (VS Code with the YAML extension, for example) check and complete the file when it starts with
`# yaml-language-server: $schema=<path to>/schema/house.schema.json`. home-studio checks the file against the same schema.

Keys marked *(viewer)* are not used to build the model: they are passed through to the viewer (the Home Assistant card) unchanged, which uses them to follow Home Assistant entities.

## Coordinates

Metres. x runs east, y north, z up. Put the origin at the house's south-west corner. Heights inside a floor are measured from that floor's level. Walls usually run east–west or north–south; see Walls for walls at an angle.

## Top level

| Key | |
|---|---|
| `format` | `1`. Optional: a file without it is format 1. |
| `house` | the house's name |
| `language` | `en` (default) or `sv`: the language of the names the builder gives windows, floors and door leaves ("Window Kitchen north", "Fönster Kök norr"), and of the element ids the viewer's register is keyed by (`window:ground:kitchen:e1`, `window:ground:kok:o1`). Pick it once: changing it later changes the ids. |
| `defaults` | `furniture` (`library` or `simple`, see Furniture), `wall` (inner wall thickness, 0.12), `outer_wall` (0.3), `sill` (0.9), `head` (2.1, top of windows and doors), `door_height` (2.05), `door_width` (0.9), `window_width` (1.2), `height` (ceiling height, 2.5), `cut` (1.25: plan views cut the walls at this height, like a plan drawing) |
| `site` | the garden and the roofs, see below |
| `floors` | the floors, from the bottom up |
| `materials` | your own materials: `{id: {color: "#rrggbb", rough, alpha, metal, name, like, pattern, cover}}` (see Materials) |
| `grid` | *(viewer)* the main fuse box, for the power-flow overlay: `{sensor, at: [x, y, z], floor, street, entry}` |
| `car` | *(viewer)* extra data for a car device: `{name, charger_mode, presence, windows, doors, label: [x, y, z], cable: [[x, y, z], ...], floor}` |
| `twin` | *(viewer)* other data for the viewer, passed through as it is |

## Site

```yaml
site:
  grade: -0.3                  # the garden's level relative to the ground floor
  plot: [x0, y0, x1, y1]       # the ground plate (default: 10 m round the house)
  ground: grass                # the ground plate's material, or false for none
  roofs:
    - {name: Main roof, type: gable, ridge: x, pitch: 35, overhang: 0.4, material: roof_tiles, gables: brick,
       chimney: {at: [7.6, 5.4], size: [0.6, 0.6]}}
    - {name: Bay, type: shed, floor: ground, rect: [2, -1.2, 5, 0], eave: 2.45, low: s, pitch: 12, material: roof_seam}
  latitude: 52.1               # only for the simulated sun when Home Assistant gives none
  longitude: 5.1
  outdoor: [...]               # trees, paving, hedges ... (see Furniture; `at` in house coordinates)
```

Optional, for the viewer: `center` (`[x, y]`, the middle of the house it turns round), `outdoor_center` (`[x, y]`, the same for the garden view) and `lift` (how high it looks at, metres). `rain` (`{axis, ridge, half, eave, slope, low}`, a gable) says by hand where rain stops; without it, it is worked out from the main roof in `roofs`. It is needed when the roof is a model of its own.

### Roofs

`site.roofs` is a list of roofs, each over its own rectangle and floor:

| Key | Meaning |
|---|---|
| `name` | Its name; unique among the roofs. Default `Roof` (one roof) or `Roof 1`, `Roof 2` … |
| `type` | `gable` (default), `hip` (four slopes; the ridge runs along the long side, a point on a square house), `flat` or `shed` (one slope). |
| `rect` | `[x0, y0, x1, y1]`: the walls it covers. Default: the outer walls of its floor. |
| `floor` | The id of the floor it sits on. Default: the top floor. |
| `eave` | The eaves' height above that floor. Default: the floor's height, or a floor under the roof's knee height. |
| `ridge` | `x` (the ridge runs east–west) or `y`. Default: along the long side. |
| `pitch` | Degrees. Default 35 (a shed roof 10, a flat roof 0). |
| `overhang` | Metres past the walls. Default 0.4. |
| `material` | Default `roof_tiles`. |
| `gables` | The gable triangles' material. Default: the floor's façade. |
| `gutters` | The gutters' and downpipes' material. Default `roof_metal`; `false` for none. |
| `low` | A shed roof: the side it slopes down to (`n`, `s`, `e`, `w`; default `s`). |
| `chimney` | `{at: [x, y], size: [w, d], material}` (size 0.6 × 0.6, material `chimney` by default): it rises from inside the roof to 0.7 m above it. |

The old single `site.roof: {...}` still works: it is read as `roofs` with that one roof. Give one or the other, not both.

**A floor under the roof** (an attic or a room in the roof) takes `ceiling: {knee: 1.0}`: the roof then rests on its outer walls at that height (the knee walls), and its ceiling follows the roof's slope up to the floor's `height`, flat above that. Walls, the façade and windows stop under the sloping ceiling (a window that no longer fits is left out). A sloping ceiling can also be given on its own: `ceiling: {knee, slope, across: x|y, from, to, flat: [[x0, y0, x1, y1] ...]}` (the height is `knee` at `from` and `to` along `across`, rising by `slope` per metre inwards; flat inside the `flat` rectangles, such as a dormer).

## Floors

```yaml
floors:
  - id: ground                 # any key; floors go bottom to top, named by `name`
    name: Ground floor
    z: 0                       # the floor's level
    height: 2.5                # ceiling height
    ceiling: {knee: 1.0}       # optional, for a floor under the roof (see Roofs)
    facade: brick              # the outside skin of the outer walls (a material), or false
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

A floor can override any of the `defaults` (`wall`, `outer_wall`, `sill`, `head`, `door_height`, `cut`, `height`). Floors below ground (`z` < 0) get no façade unless you ask for one.

### Walls

A wall is its centre line. It runs on by half its thickness at both ends, so corners close (`extend: false` stops that).

```yaml
walls:
  - from: [0, 0]
    to: [10, 0]
    outer: true                # an outer wall: thicker, gets the façade, shapes the footprint
    thickness: 0.3             # optional
    material: wall             # optional (inside colour)
    facade: render             # optional: this wall's own façade material
    finish: {n: "#c8d6e5", s: wall_tiles}   # optional: each face's colour or material, by side (n/s/e/w, or left/right seen from `from`)
    plinth: "#3d4147"          # optional, outer walls: its plinth (the façade below the floor, down to the garden); the material `plinth` by default
    top: 2.45                  # optional: an outer wall's top (a bay under its own lower roof), instead of up to the next floor
    out: s                     # optional: which side is outside
    openings:
      - {type: window, offset: 1.0, width: 1.8}
      - {type: window, offset: 6.0, width: 0.8, sill: 1.3, head: 2.0}
      - {type: door, offset: 3.8, width: 0.9, door: {name: Terrace door, entity: binary_sensor.terrace_door, hinge: start, opens: s}}
      - {type: open, offset: 7.5, width: 1.6}
  - [6, 0, 6, 4.6]             # short form: from x, y to x, y
```

`offset` is measured along the wall from its `from` point to the opening's near edge, so moving a wall's ends keeps its openings where they are on the wall.

**A wall's finish is a property of the wall, never a part of its own.** `finish` gives each face its own colour or material (on an outer wall's outside, the façade's face); the wall's colour (`material`), its façade (`facade`), its plinth (`plinth`), and the skirting boards, door and window casings and door linings the builder adds are built into the wall's own objects. Moving or removing the wall takes all of it along, and nothing in the house file lists a finish apart from its wall.

A window with `frame: false` is only the hole: for a window whose frame and glass come from a model.

A wall can also run at an angle (`from: [8.4, 0]`, `to: [10, 1.6]`, a corner cut off): it is built along its own axis and turned into place. A door in it opens `left` or `right` (seen from `from` towards `to`).

A door opening gets a door leaf, unless you set `leaf: false`. The leaf takes these settings (under `door:`):

| Key | Meaning |
|---|---|
| `name` | Must be unique. It gives the element id, for example `door:terrace-door`. Default `Door <floor> <wall>.<opening>`. |
| `entity` | *(viewer)* A door contact sensor. The leaf swings open while the sensor is on. |
| `hinge` | `start` or `end`: which end of the opening the hinge is at, counted from the wall's `from` point. |
| `opens` | The side the door swings to. `n` or `s` on an east–west wall, `e` or `w` on a north–south wall, `left` or `right` on a wall at an angle. |
| `swing` | How far it opens, in degrees (default 80). |
| `glass` | `[from, to]`: a glass strip, in metres from the hinge. |
| `material` | The leaf's material (default `door` in an outer wall, `door_inner` inside). |
| `outer` | Whether it is an outer door (default: whether the wall is outer). |
| `height` | The door's height. |
| `open` | The angle it is drawn open at when it has no sensor. |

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
| `area` | *(viewer)* The Home Assistant area id: its temperature and humidity sensors label the room. |
| `temperature`, `humidity` | *(viewer)* Sensors that override the area's. |

### Stairs

```yaml
stairs:
  - {rect: [3.65, 4.75, 4.55, 7.6], up: n, rise: 2.7, steps: 15, material: oak}
```

`up` is the direction you walk when you go up (default `n`). `rise` defaults to the floor's height plus 0.2, `steps` to one per 18 cm.

### Furniture

```yaml
furniture:
  - {type: sofa, at: [3.0, 1.0], size: [2.4, 0.95], rot: 0, material: fabric}
  - {type: kitchen, at: [9.54, 2.0], rot: 90, size: [3.2, 0.62]}
  - {type: paving, rect: [4.6, 8.15, 5.6, 14], material: pavers}
  - {type: sideboard, model: lib:sideboard-oak, at: [2.2, 3.1], rot: 90}
  - {type: parts, at: [2, 2], parts: [{box: [-0.3, -0.3, 0.3, 0.3, 0, 0.5], material: oak}, {ball: [0, 0, 0.7, 0.2]}]}
```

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
| `model` | Draw it with a model, stretched to `size`: `lib:<id>`, a model from home-studio's model library; a [Kenney Furniture Kit](https://kenney.nl/assets/furniture-kit) name (`loungeSofaCorner`, `bedBunk`, `kitchenStove` …); or your own `.glb` file (a path relative to the house file). |
| `facing` | For your own `.glb`: the side its front faces in the file (`s`, the glTF convention, by default). |
| `style` | `simple` draws the plain built-in shape instead of the library model. |
| `frame`, `fabric`, `soft`, `metal`, `legs`, `bedding` | Materials for a library model's parts: wood, upholstery, sheets and porcelain, metal. `material` paints the main part. |

Sofas, armchairs, beds, tables, chairs, desks, wardrobes, sideboards, fridges, washing machines, toilets, washbasins, bathtubs and plants are drawn with low-poly models from the Kenney Furniture Kit (CC0), painted with the thing's materials. Set `defaults: {furniture: simple}` for plain shapes everywhere.

The types are:

| Group | Types |
|---|---|
| Your own shapes | `box`, `cylinder` (`r`, `h`), `parts` |
| Living room | `sofa`, `armchair`, `rug`, `sideboard`, `bookcase`, `piano`, `plant`, `tv`, `speaker` |
| Tables, chairs and storage | `table`, `round_table`, `chair`, `desk`, `wardrobe` |
| Bedroom | `bed` |
| Kitchen | `kitchen` (a run of base cabinets with a worktop; options `upper`, `sink`, `hob`), `island`, `fridge` |
| Bathroom and laundry | `toilet`, `washbasin`, `bathtub`, `shower`, `washer` |
| Heating | `radiator` |
| Garden and driveway | `car`, `tree` (`r`, `trunk`, `shape`: `round`, `conifer` or `birch`), `bush` (`r`, `shape`: `clump`, `ball`, `grass` or `column`; `alt` a second green), `hedge` (`leafy: false` for a plain block), `paving` (`h`), `pergola` (`h`, `roof`: `slats`, `solid` or `glass`, `open`: the side against the house; shows only in the outside view, like the roofs, unless `exterior: false`), `fence`, `water` (a pond, `rim: false` for no stones), `flowerbed` (`colors`, `density`), `planter`, `shed` (`roof`, `door`), `parasol` (`r`), `trampoline` (`r`), `mailbox`, `lamppost` (`h`), `stones` (stepping stones along `points`) |

`type: import` entries (a whole `.glb` brought in with `model:`, changed object by object with `place:` and `drop:`) still load, for houses converted from hand-built scripts; home-studio's converter turns them into proper entries.

### Devices

Devices are furniture with an `entity` and a `kind` *(viewer)*, which tell the viewer how the thing follows Home Assistant:

| kind | entity | the viewer shows |
|---|---|---|
| `screen` | media_player | the screen glows while playing (use `type: tv`) |
| `speaker` | media_player | rings of sound while playing |
| `running` | binary_sensor / switch | a status light while on; `steam: true` also sends up steam; `remaining: sensor.…` (minutes left) and `status: sensor.…` (its programme's state) |
| `heat` | climate | a warm glow while heating (`type: radiator`) |
| `fridge`, `meter` | any | tap for details |
| `turntable` | media_player | spins while playing from its line or phono input |
| `water` | switch / valve | sprays while on (a garden tap) |
| `charger` | sensor (charger mode) | glows while charging |
| `car` | sensor (battery %) | shown while `presence` is home; `lock` |
| `lift` | binary_sensor | a garage door that opens with its sensor |
| `heatpump` | binary_sensor (heating) | pipes glow; `tap`, `boost`, `hot_water`, `supply`, `label` |
| `mower` | sensor (activity) | drives its zone while mowing; `location` |

Any thing can also carry *(viewer)* `alert` (an entity) and `alert_text`, or `alert: {entity: text, ...}` for several: a red tag over it while the entity is on.

### Lamps

```yaml
lamps:
  - {entity: light.living_room_ceiling, kind: ceiling, at: [3.0, 2.3]}
  - {entity: light.kitchen_spots, kind: spots, points: [[7.2, 1.0], [8.6, 1.0]]}
  - {entity: light.desk_lamp, kind: table, at: [1.2, 7.6], z: 0.74}
  - {entity: light.porch, kind: lantern, at: [4.35, 8.17], out: n}
```

`entity` *(viewer)* is the light it follows. The kinds are `ceiling`, `spots`, `pendant`, `chandelier`, `crystal`, `floor`, `table`, `mushroom`, `ball`, `window`, `candles`, `wall`, `lantern`, `bollard` and `string`. `wall` and `lantern` take `out`, the side they face. `candles` is an electric candle bridge on a sill at height `z` (default 0.9 m): `out` is the side the window faces, `n` the number of candles (default 7) and `w` the width (default 0.44 m). `bollard` puts garden post lights at `points`, standing on the garden level (`h`, default 0.75 m). `string` hangs festoon lights between `points` at height `z`. Every kind also takes `z`, `watts`, `color` (RGB, 0–1) and `name`; `mesh: false` gives only the light, no fitting.

A lamp's uid is `<floor>:lamp:<name>`, its name by default the entity without its domain (`hall` for `light.hall`).

### Sensors and power *(viewer)*

```yaml
motion: [{entity: binary_sensor.hallway_motion, room: hall}]        # the room's floor glows
leaks:  [{entity: binary_sensor.bathroom_leak, at: [9.3, 6.4]}]     # a puddle while wet
power:  [{sensor: sensor.washer_power, label: Washer, kind: appliance, at: [9.6, 7.55, 0.9]}]
```

Each `power` item is a consumer in the power-flow overlay, with a line from the fuse box (`grid`) to it. `kind` sets its colour: `heat`, `water`, `car`, `appliance` or `cold`.

## Materials

You can name a material by its id, or give a plain `#rrggbb` colour. Patterns (planks, tiles, brick, roof tiles, boards …) are drawn on the patterned materials. Give one of them your own colour under `materials:` and the pattern takes that colour, for example red brick. A material of your own can take another one's pattern and weather (`like`), or name them (`pattern`, `cover`):

```yaml
materials:
  brick: {color: "#b0634c"}                                  # all brick red
  garden_wall: {name: Garden wall, like: brick, color: "#8a8178"}
  oak_deck: {name: Oak deck, color: "#a77b52", pattern: decking, cover: paved}
```

Every material of your own needs a `color`. `pattern` is one of the patterned materials below (by id); `cover` is how snow, frost and rain show on it: `grass`, `leaf`, `roof` or `paved`.

| Group | Materials |
|---|---|
| Floors | `wood_floor`, `herringbone`, `floor_tiles`, `stone_tiles`, `wall_tiles` |
| Façades and roofs | `brick`, `panel_white`, `boards`, `boards_black`, `garage_panel`, `roof_tiles`, `roof_seam` (black standing-seam metal) |
| Outside | `decking`, `decking_grey`, `pavers`, `slabs`, `gravel`, `grass`, `lawn`, `fence`, `lattice` |

Plain colours: `wall`, `render`, `concrete`, `carpet`, `oak`, `walnut`, `white`, `black`, `grey`, `steel`, `brass`, `fabric`, `fabric_light`, `fabric_warm`, `cushion`, `bedding`, `rug`, `cabinet`, `worktop`, `plant`, `pot`, `shade`, `porcelain`, `leaves`, `hedge`, `trunk`, `water`, `asphalt`, `plinth`, `conifer`, `birch_bark`, `soil`, `bark_mulch`, `stone`, `roof_metal`, `timber`, `shrub_dark`, `shrub_red`, `grass_tall`, `door`, `door_inner`, `door_dark`, `chimney`. Window frames use `frame`; give it a colour under `materials:` for black frames. The list is in `src/geom/materials.ts`.

## Where things are: `src`

Every wall, door, room, stair and movable thing in the built model knows where it comes from in the house file, as a short path: `ground.walls[3]` (the fourth wall of the floor with id `ground`), `ground.walls[3].openings[0]`, `ground.rooms[1]`, `ground.furniture[4]`, `site.outdoor[2]`, `site.roofs[0]` (`site.roof` for the old single roof). The editor finds the lines to change by it.

## Changes from the ha-house3d house file

- `format: 1` at the top (optional; a file without it is format 1).
- `site.roofs: [...]`: several roofs, each over its own rectangle and floor, and the `shed` type, `rect`, `floor`, `eave`, `gutters`, `low` and `name` keys. The old single `site.roof` is read as a one-roof list.
- `site.card` is not read any more: home-studio works out the site values the viewer needs itself (or takes `site.center`, `site.outdoor_center`, `site.lift` and `site.rain`; `convert` moves `site.card.roof` to `site.rain`). A file that still has it loads, with a warning.
- The top-level `twin:` is passed through to the viewer as it was.
- A thing's `model:` can be `lib:<id>`, a model from home-studio's model library.
- `type: import` entries still load, until the converter has turned them into proper entries.
