# Agent guide: editing a house

Short loop: **inspect → query → plan → preview → write → verify**. Every output below is real, taken from a copy of
`small-villa` (`cp ../ha-home-studio/examples/small-villa/house.yaml v.yaml`) and trimmed with `…`.
Run `bun src/cli/main.ts <command> --help` for details. `edit --help` lists the edit ops by family (names only);
`edit --help wall` (a family) or `edit --help stair.add` (an op) gives fields, summaries and examples. Over MCP: dry_run
`help: "ops"`, then `help: "ops wall"` or an op name. Never edit the owner's house; work on a copy unless told otherwise.
Outputs are JSON (inspect, edit, preview) or compact text (query). Metres and degrees.
The house is 24.8 KB; the whole loop below costs about 2 KB of output.
A house that is not modelled yet: see **Starting from a plan** near the end.

```
hs() { bun src/cli/main.ts "$@"; }
```

## 0. Certainty: what is true, and what you may change
House measurements carry marks (#362; docs/format.md "Confirmed and guessed measurements"). `inspect` rows show them as
`certainty` (`{"length":"confirmed","height":"guessed"}`; `--fields id,certainty,dims` gives `"dims":"len 4.2✓ h 2.5~ t 0.3"`), and
`query` text puts ✓ (confirmed) or ~ (guessed) after a size, with a legend line. `hs certainty v.yaml` counts them per floor.

- **confirmed** ✓: a person measured or confirmed it. It is the truth. Never change it without the owner's say-so. Edits that
  change it, even indirectly (moving a joined wall end, changing a default), are refused with
  `Wall w1 length is confirmed (4.20 m); unlock to change …`. When the owner asks for the change, add `--unlock w1:length`
  (or `{"op":"unlock",…}`; `--reconfirm` only when the owner gives the new value as measured). Do not route around a refusal.
- **guessed** ~: a rough estimate. Correct it whenever better information appears (a drawing, a photo, the owner's words), and
  say in your reply what you changed and why.
- **unmarked**: neither. Change it when the task needs it, and mention what changed. Do not treat the current value as
  sacred just because it is in the file.

Never `confirm` a quantity yourself unless the owner told you the value was measured; `guess` what you estimate.

## What a write replaces is kept (#896)
Every command that writes a house file (`edit`, `do`, `propose accept`, `measure apply`, `convert --out` over a file, …)
first keeps the text it replaces in `history/` (a loose house: `<house>.history/`), reason `before-command`, when no
version holds it. A text that a command wrote itself is kept at most once in ten minutes; a person's always. The house
file is written exactly as before. A version that cannot be kept gives a warning on stderr and does not stop the write.
A script of your own that writes `house.yaml` directly has no such net: use `edit`, or run `hs snapshot create` first.
`hs snapshot list|diff|restore` finds the text again; `prune --keep N` counts what a person saved apart from the rest.

## Project folders (`project`, #398)
A project folder `Name.hstudio/` holds `project.yaml`, `house.yaml`, `alts/`, `assets/` (models, textures, palettes,
references, views), `private/` (records, measuring log and photos, links, annotations, the radio map, the garden journal) and `history/`; any command
that takes `<house.yaml>` takes the folder. `hs project new Name.hstudio` makes an empty lot; `hs project info <path>
[--json]` shows kind, paths, private files and warnings. `hs project migrate v.yaml [--dry-run]` copies a loose house
and its sidecars into one (references become `assets/...`, alternatives included; `--move` removes the loose files
after checking the copies); `hs project unmigrate Name.hstudio [--to DIR]` puts the loose layout back. A house file
must only name files inside the folder: build and publish refuse others ("… is outside the project folder; move it
into assets/"). `pack` writes `Name-<date>.hstudio` `--for someone-else` (the default: no place on the
map, neighbours, private files, history, comments, notes marked private, links or paths to other files, camera data in
pictures) or `--for myself` (everything but passwords and tokens). `--location`, `--private` and `--history` add one
thing each. It lists what it left out; `hstudio.json` keeps only the kinds (`left_out`), and `unpack` says them. Names,
other notes, plan pictures and PDFs go along as they are (#819, `src/io/archive-share.ts`).

**Templates (#308).** `hs new Name.hstudio --template villa [--width 14 --depth 9 --storeys 1 --storey-height 2.5
--roof hip --pitch 22 --bedrooms 3 --plot-width 32 --plot-depth 30]` makes a project folder (a `.yaml` name: a loose
file) from a starter: `villa`, `two-storey`, `one-and-a-half` (#891: the Swedish 1½-planshus, bedrooms under a gable roof
with knee walls, two dormers and roof windows; `--width 10.5..13 --depth 7.6..9.5 --storey-height 2.4..2.7 --knee 1..1.2
--pitch 38..45`, always one stair and four bedrooms), `hillside` (`--slope`, a terrain pad), `apartment` (no site, a balcony),
`cottage`, `small-cottage` (#696: one room with a kitchenette, a bathroom and a low gable roof; `--width 4..8 --depth
4.5..8` OUTSIDE the walls, unlike the other templates' centre lines, `--storey-height 2.2..2.8 --pitch 10..45`, at most 40 m² outside), `garage` (a detached garage and driveway, `--cars 1|2`) or `empty`. `hs templates [--json]` lists them with
their parameters, defaults and ranges. Rooms sit either side of a corridor with a door each, windows on the outer
walls, a U stair in the hall for more storeys; walls and openings get stable ids, nothing is bound to Home Assistant.
What had to change to fit (a deeper house for the stair, fewer bedrooms) is printed as a note. The generator is
`src/core/templates.ts` (`templates()`, `makeHouse(id, params, {name})`, `planHouse` with notes), node-free.

**From Live Home 3D (#504).** `hs import plan.lhzd <Name.hstudio | house.yaml> [--name N] [--force] [--dry-run] [--json]`
makes a new house from a Live Home 3D project; in the editor, File > Open file or a drop on the page does the same and
opens it as an unsaved new house. Both say what was brought in, what was changed on the way and what was left out
(`--json`: `report: [{part: in|changed|out, key, n, vars, text}]`).
- Brought in: floors, walls (thickness, openings), rooms, roofs, garden paths, contour lines and spot heights. The plan is
  turned so that most walls run along x and y, with the south-west corner at 0, 0. Walls within half a degree are squared,
  walls within 2 cm of one line share it, ends reach the centre line of the wall they meet, and numbers are whole centimetres.
- Changed: a curved wall is straight, every wall is as high as its floor, every door is a plain hinged door, a shaped window
  is a rectangle, a roof covers a rectangle with one pitch. Outer walls are the ones with the outside on one side.
- Left out: stairs, furniture and plants (the file has their sizes only as 3D models), grass and water, colours, materials
  and styles. Names of up to eight of them are in the report.
- No measurement is marked `confirmed` or `guessed`. Run `check`, then correct doors, stairs and roofs by hand.
- The file is untrusted: the zip's size, entry count and paths are limited (only `project.xml` is unpacked, 64 MB at most),
  the XML may define no entities, and a value that is missing or impossible leaves that one thing out or refuses the file.
  Code: `src/io/livehome.ts` (the format is described at its top), `src/io/xml-read.ts`, `unpackOne` in `src/io/archive.ts`,
  `src/cli/import.ts`, `src/app/livehome-open.ts`.

**Getting the project file (#1052).** The planner has no menu that saves its project file: its own menus give a PDF
(drawings and a list of articles, no positions) and a share link, and the link cannot be read without the planner's own key
(#1027, dropped). Saved projects need the planner's account. The only way we know to the file is the browser's developer
tools: with the project open in the planner, the Network tab's request whose name ends in `.BMPROJ` is the file (Save /
Copy response). That is a workaround for people at ease with developer tools, not something the planner offers, and it may
stop working; say so plainly to anyone who asks, and never sign in or fetch on someone's behalf.

**A kitchen from an online kitchen planner (#1025).** `hs import kitchen.bmproj --into <house> [--floor ID] [--near X,Y] [--replace] [--prefix P] [--material M] [--worktop M] [--handle H] [--front flat|framed]`
prints edit ops (pipe them to `edit --write --expect REV`, or `alt edit … --ops`); what was fitted and left out goes to stderr.
The project file is the planner's own JSON (`core.buildingDocument.buildings[0].levels[0]`: walls as centre lines in mm,
`furnitures` with a column-major 4x4 `transfo` in mm and width/depth/height in `parametersConfig`). Each cabinet becomes a
`kitchen_unit` by its own options, never a product name: sink (with its tap), hob, dishwasher, fridge, oven (tall, or base),
blind corner, drawers (their push openers), wall cabinets (above 1 m). Appliances are the cabinet's options (#1030): a hob
with `extractorHob` is `downdraft: true` (no hood), a tall oven cabinet with `micro` is `microwave: true`. Cover panels
(`coverPanel` pieces, and a cabinet's `leftCoverOption`/`rightCoverOption`, 12 mm, once where both say the same) are
`panel` pieces of their own; fillers 40 mm and wider are `panel` (narrower ones are left out), a corner filler is a worktop
piece over the dead corner (only when the file draws no worktop run); accessories are left out. Base cabinets get the 20 mm
of front and the worktop's thickness in their size (60 cm deep, 80 + 8 legs + 2.8 cm: [w, 0.62, 0.91]).
The look (#1029): the runs (`isKitchenLinear` items; which is which from `furnitureToLinearTypeMap`, else their shape) are
read from their `embedResourceInfo.designTree`: each worktop board (an extruded sketch, cut-outs left out) is a `worktop`
piece the size of the board, overhangs and all, cut round the sink and hob cabinets, which keep their own piece (a board
has no holes); the other base cabinets get `worktop: none`. Each straight stretch of a plinth sweep is a `plinth` piece
(the floor cabinets then stand on their legs, `z` and `plinth: 0`), a riser over tall cabinets a `panel`. `handle: none`
for push openers or an empty handle (a cabinet that says nothing goes with the others, else the style). Colours: the style
(`linkedDistribs[].data.style`: `baseCabinetFrontID`…, or `furnitureStyle`/`linearStyle`), the runs' and cabinets' own
product ids, looked up in `productResourceInfos` for a colour or material parameter (`#rrggbb`, `…color_green`, `oak`);
each colour becomes one `material.add` (`kitchen_fronts`, `kitchen_wall_fronts`, `kitchen_worktop`, `kitchen_plinth`, named
by the caller's `materialName`). Real projects usually name only product ids: then `--material`/`--worktop` (or the
house's defaults) stay and `left` says so. Nothing is fetched from the network.
The kitchen is turned (by quarters) and moved so that the most cabinet backs touch the floor's walls without a cabinet in a
wall; `--near` keeps it within 2.5 m of a point. Code: `src/io/kitchen-planner.ts`, `src/cli/kitchen-import.ts`.
In the editor (#1028) File > Open file or a drop with the project (`.bmproj`, or a `.json` that is one) while a house is
open starts the Kitchen tool on the ground floor: the kitchen is shown where it fits without changing the house, the bar
turns it by quarters (the best place for each turn), Replace (on) leaves out the kitchen units it covers, it can be dragged
or moved with the arrow keys (Shift: 10 cm), and Put it in is one step of undo; Escape ends with no change. Pieces are named
in the editor's language. Code: `src/app/tool-kitchen.ts`; browser suite `kitchen-import`.
**The planner's room as a new house (#1031).** `hs import kitchen.bmproj <Name.hstudio | house.yaml> [--name N] [--force] [--json] | --dry-run`
(no `--into`) makes a house like the Live Home import: one floor `ground` (height from the level's `wallHeight`), the walls
from their centre lines with thickness and height (the south-west corner of the centre lines at 0, 0; outer where the
outside is on one side), the `bays` as windows and doors on the wall whose centre line their `transfo` stands on (`width`,
`height` from `parametersConfig`, the sill from the placement's z; a door has `opening_side`, or stands on the floor and is
1.7 m or taller), rooms from the areas the walls and `roomSeparators` close in, named by the planner's `rooms` (their
`idOrigin` ids round them) or numbered; then the kitchen as drawn (`kitchenOps`, no fitting). In the editor, opening a
planner file with no house open does the same as an unsaved new house with a report. Code: `src/io/kitchen-room.ts`,
`src/app/kitchen-room-open.ts` (loaded with import()).

**A room scan in the editor (#389).** File > Open file, or a drop on the page, takes an Apple RoomPlan scan saved as JSON (or the
`room-scan` JSON of `capture`, below). It is read on this computer and sent nowhere; no path is stored.
- With no house open it becomes an unsaved new house named after the file (the only place its name is used), turned so that its walls run straight, with a report of what came in.
- With a house open it is reviewed: the scan is laid on the house's own walls (every quarter turn, every floor), or put beside
  the house when it looks like no room there; drag it, use the arrow keys, Turn 90° or Lay on the walls. The panel lists per
  floor what is new, what differs (both measurements) and what is the same to within 5 cm. New things are ticked unless the scan
  was unsure or something is already in their place; differences are not ticked. The plan shows the choice. Add is one undo step.
- Values are marked `guessed` with the source "room scan". Confirmed measurements that would change are listed in a dialog with
  a tick of their own. The same scan again finds everything the same, wherever the phone started.
- A phone sees the faces of walls: they are moved to the middle of the house's wall, halfway between two scanned faces (which
  gives the thickness), or half a usual wall out from the room. A scan of one room never shortens a longer house wall.
- Not read: Polycam's own formats, point clouds (PLY, E57, LAS) and .usdz; the editor says to export JSON. New walls are not
  marked as outer walls. Code: `src/io/scan-read.ts` (limits, refusals), `src/core/scan-fit.ts` (where it lies),
  `src/core/scan-review.ts` (states, staging), `src/app/tool-scan.ts`, `src/app/scan-open.ts`.

## 1. Inspect
Start with the summary, never the file. It also gives the **revision** you need for every write.

```
$ hs inspect v.yaml
{"version":1,"revision":"Y6AWmSxo…","units":"m","result":{"floors":[{"id":"ground","z":0,"bounds":[-0.15,-0.15,10.15,8.15],"walls":8,"rooms":5,"furniture":43,"devices":5,"lamps":10},{"id":"upper",…}],"outdoor":98,"warnings":0}}
$ hs inspect v.yaml --kind room --fields id,name,bounds
… {"id":"living","name":"Living room","bounds":[0,0,6,4.6]},{"id":"kitchen",…
$ hs inspect v.yaml --id ground:sofa:sofa --fields ref,bounds,approx
… {"ref":{"kind":"item","id":"ground:sofa:sofa","revision":"Y6AWmSxo…"},"bounds":[1.2,0.195,3.6,1.145],"approx":true}
```

Filters: `--floor`, `--kind`, `--id`, `--bounds`, `--limit` (+ `--cursor`). Ids written `floor:type:name` or `floor.walls[i]`
are derived from the current revision, so edits that use them need `--expect`. Explicit ids in the file (like `cabinet`) don't.

On sloped sites the summary includes `result.site` with grade, plot and `terrain` settings. The terrain block counts spot heights, contours and flat pads, so the summary stays small. Heights in the terrain controls are relative to the grade. Try `hs inspect test/fixtures/terrain/house.yaml` on the public slope cottage. To reshape the ground freely use `terrain.sculpt` (raise, lower, smooth, flatten along a path; one stroke is one op; docs/format.md, Sculpting). It leaves spot heights, contour lines and pads where they are.

A room's `area` and `size` in `inspect` and `query`, and every area in schedules and quantities, are **inside the walls**
(format.md, The area and boundary length a person reads), whether its `points` are on centre lines or wall faces. To
check a size the owner gives ("the room is 4 x 3"), compare it with these, not with the outline's coordinates.
`dimension.edit {room, side, value}` takes the inside length.

## 2. Query
Questions about space, answered in a few lines. Contact is not a collision; `~flag` marks nominal sizes.

```
$ hs query v.yaml contents living          # what is in a room
ground/living "Living room" 27.6 m² [0,0,6,4.6]
  ground:sofa:sofa furniture sofa @2.4,0.67 2.4x0.95x0.8 ~height-nominal
  …
$ hs query v.yaml near ground:sofa:sofa --radius 1 --limit 3
ground ground:sofa:sofa @2.4,0.67 in living r=1 m ~height-nominal
  wall ground.walls[0] left 0.04 m
  item ground:box:cushion-1 box 0 m
  …  +0 walls, +6 items beyond --limit
$ hs query v.yaml clearance ground:sofa:sofa
  COLLISION ground:radiator:radiator depth 0.1 m area 0.1 m² vert 0.6 m ~height-nominal,size-nominal
  gap ground:rug:rug 0.06 m
  …
$ hs query v.yaml violations --floor ground --limit 3
ground: 4 overlap, 1 blocked door, 0 outside rooms, 5 in wall, 0 wall issue (13 stacked, …)
  overlap ground:sofa:sofa x ground:radiator:radiator depth 0.1 m …
```

`violations` exits 0 even when it finds problems: read the counts. Exit 4 means nothing matched.
Before changing a component or a door/window style, `hs query v.yaml uses <id>` lists what follows it and which keys
each one overrides (#222).
The villa has pre-existing violations; compare counts before and after instead of expecting zero.

## 3. Plan, then preview
A batch is a JSON array on stdin. Without `--write` it is a dry run. `--preview OUT.png` also draws BEFORE | AFTER side by
side (plan view, no Chrome; OUT must not exist). Look at the image only when the numbers are not enough.

```
$ cat b1.json
[{"op":"move","id":"ground:sofa:sofa","at":[2.4,1.2]},
 {"op":"move","id":"ground:box:cushion-1","at":[1.55,1.03]},
 {"op":"move","id":"ground:box:cushion-2","at":[3.25,1.03]}]
$ hs edit v.yaml --expect Y6AWmSxo… --preview p1.png < b1.json
{"version":1,"revision":"Y6AWmSxo…","dryRun":true,"units":"m","changes":[{"id":"ground:sofa:sofa","fields":{"at":[2.4,1.2]}},…],"warnings":[],"preview":{"file":"p1.png","view":"plan","floor":"ground","changedIds":[…],"bytes":46063,"width":1226,"height":526,…}}
```

A new or empty file has a revision too: `hs inspect seed.yaml` gives `{"revision":…,"result":{"floors":[],"empty":true}}`, so the first `edit --write --expect REV` (`house.init`, `floor.add`, …) needs no hand-made hash. A wall with its own `id` (`wall.add … "id":"chimney"`) is named by it in later ops and needs no `--expect`.

Without `--expect` a derived id fails: `{"error":{"code":"invalid_input","index":0,"target":"ground:sofa:sofa","message":"derived ID requires --expect from inspect"}}` (exit 2).
A bad batch changes nothing; `index` is the failing operation. Use `--view 3d` for a Chrome render.

## 4. Apply
Same batch, same revision, plus `--write`. The reply carries the **new** revision.

```
$ hs edit v.yaml --write --expect Y6AWmSxo… < b1.json
{"version":1,"revision":"hhabb3gw…","dryRun":false,"units":"m","changes":[…],"warnings":[]}
```

## 5. Verify
```
$ hs query v.yaml violations --floor ground --limit 3
ground: 3 overlap, 1 blocked door, 0 outside rooms, 5 in wall, …    # was 4 overlap: the sofa/radiator overlap is gone
$ hs preview v.yaml --view plan --out after.png --floor ground --focus ground:sofa:sofa
{"file":"after.png","bytes":14390,"width":632,"height":632,"pxPerMetre":105.41,"floor":"ground","view":"plan",…}
$ hs check v.yaml --strict       # before handing over; exit 0 = ok
```

`hs preview v.yaml --out outside.png --floor all` (iso) draws the whole house from outside with its roofs, like the editor's Outside view; it takes no `--focus` or `--marks`.

From a place and with a lens of your own, outside or in a room, without a states file (#931):

```console
$ hs preview v.yaml --camera=-7,-9,1.6 --target 5,4,2.2 --fov 55 --out garden.png    # the whole house with its roofs
$ hs preview v.yaml --camera 0.4,3.6,1.5 --target 6,0.8,1.2 --fov 75 --out room.png  # whole walls and the ceiling
```

House metres, z up; `--fov` is up and down, 5 to 100 (38 outside and 65 in a room when left out). It is a clear afternoon in June with the lamps
off; `--states FILE` gives another day, hour, weather or lit lamps. A camera inside something is refused (`--anyway` draws it).

**Beside a photo (#934).** When the person has a photo of the house, put it in the house's folder and compare:

```
$ hs edit v.yaml --write --expect <revision> <<< '[{"op":"view.add","id":"south","name":"From the south","floor":"all","camera":{"position":[4,-12,1.6],"target":[4,0,2.5],"fov":50},"photo":"views/south.jpg"}]'
$ hs preview v.yaml --compare south --out south.png      # photo to the left, model to the right; --blend lays them over each other
```

First move the view's camera (`view.set`) until edges you are sure of agree, then correct the model. The camera is drawn just
where the view says. The picture shows somebody's home: keep it, and the compared picture, out of what you send or publish.
Only the photo in the house's folder is left out of shares by itself, not the PNG you made from it.

For a realistic picture to show a person, not to check your work: `hs photo v.yaml --out photo.png` (Apple silicon, after `photo setup`; [photos.md](photos.md)). With `--camera` in a room, its lamps are lit and the room is light (`--lights off`: daylight only).
For a film along a saved walkthrough or the tour: `hs film v.yaml --path ID | --tour --dry-run` first (it says how long it takes, often an hour or more), then
`--quick --out try.mp4` to look at the way, then `--out film.mp4` ([film.md](film.md)). Doors on the way stand open; the house file is not changed.

`preview` (no `--view`) is iso and needs Chrome; add `--fast` for a quicker 720 px image. `--focus <room key>` works only with `--view plan`.
For a small sensor check, use `--view plan --layers walls,devices --focus "ground.power[0]" --pixels 60000`. Substitute the floor ID and zero-based index from the current file. Motion and leak references use `motion` and `leaks`. The devices layer also shows lamps and device footprints.

## 6. Stale revision (exit 3)
Someone (or you, earlier) wrote since your inspect. Nothing was changed. Re-inspect, re-check that your plan still makes sense, retry.

```
$ hs edit v.yaml --write --expect Y6AWmSxo… < b1.json; echo rc=$?
{"version":1,"error":{"code":"stale_revision","message":"source changed. Inspect again before retrying"}}
rc=3
$ hs inspect v.yaml | head -c 80       # take "revision" from here
$ hs edit v.yaml --write --expect hhabb3gw… < b1.json
```

Exit 3 also means a lock file `<house>.home-studio.lock` is in the way; the message says so. "Safe to remove" is said only when the
writer that made it is certainly gone: remove that file and retry. Any other lock may be live: wait, or ask.

Never invent or reuse a revision; derived ids and wall/opening indexes may have shifted.

## Typical batches
Within one batch, `"as":"name"` binds a target and `@name` (`@name.N` for chain walls) refers to it later; indexes refer to
the state after earlier operations.

**Wall chain + door + room by click** (a 3×3 m shed east of the villa, one batch, dry run first):
```
[{"op":"wall.add","floor":"ground","points":[[11,0],[14,0],[14,3],[11,3]],"closed":true,"thickness":"20 cm","as":"shed"},
 {"op":"opening.add","wall":"@shed.0","kind":"door","width":0.9,"centre":1.5},
 {"op":"room.add","floor":"ground","name":"Shed","from_click":[12.5,1.5]}]
$ hs edit v.yaml --expect hhabb3gw… --preview p2.png < b2.json
… "changes":[{"op":"wall.add","id":"ground.walls[8]","from":[11,0],"to":[14,0],"length":3,"joins":["ground.walls[11]","ground.walls[9]"]},…,
  {"op":"opening.add","id":"ground.walls[8].openings[0]","offset":1.05,"width":0.9,"spans":{…}},{"op":"room.add","id":"shed","floor":"ground","area":9}], …
$ hs query v.yaml contents shed          # after --write
ground/shed "Shed" 9 m² [11,0,14,3]
  ground.walls[8].openings[0] door off 1.05 w 0.9
```
`from_click` fails when the walls leak: `no room at [20, 20]: the point is outside every closed ring of walls` (exit 2).
Closing the ring first matters; the error names the click point.

**Painting** (`paint`, #1004): one command to paint walls, floors, ceilings, furniture, doors, stairs and
roofs, part by part: this one, the whole room or all like it, and back to the original.
```
{"op":"paint","target":"ground:box:wall-cabinet-1","part":"fronts","material":"#7a8f6a","reach":"room"}
{"op":"paint","target":"ground.walls[4]","side":"e","at":0.5,"material":"sage","reach":"room"}
{"op":"paint","target":"kitchen","part":"walls","material":"sage"}         a room's parts: floor (default), ceiling, walls
{"op":"paint","target":"ground:sofa:sofa","material":null}                  back to the original
```
- `target` is a thing's id, name or place, or a list of them. `part` is its key (`frame`) or what it is called ("fronts",
  "legs", "worktop", "wall units", "railing", "gables", "plinth"); left out, its main part. A wrong part is refused with the thing's own list.
- `reach`: `this`, `room` or `house`. For a wall face, `room` is every wall face that looks into the same room, never the
  other side or the next room's part of an open wall; `house` is every part of a wall in the same colour now, indoors and
  outdoors apart. Floors, ceilings, roofs, balconies and garden features: those in the same colour now (a feature: also of
  the same type). Pieces and stairs: the same component, or without one the same type and model (a plain box: also the same
  size). Kitchen cabinets: of one kind (under the worktop, on the wall, full height), or in the same colour now. Doors: the
  same style, outer and inner apart. A wall or door between two rooms needs `room` as well.
- Only the things themselves are written, never the component they share, and tiles and other bands with a height stay.
  `null` removes the key, so the thing follows its component, model or wall again.
- The answer has `changed` (how many), `changes` and `skipped` with why. `preview: true`, or `edit` without `--write`, is a
  dry run. `fixed: [ids]` are left alone.

**Add a door to an existing wall:** find the wall with `inspect --kind wall --floor ground --fields id,bounds`, then
`{"op":"opening.add","wall":"ground.walls[2]","kind":"door","width":0.9,"from_start":2}` (use `from_end` to measure from the other end).
Change it later with `opening.move`, `opening.set` (width, `flip`) or `opening.delete`.

**Double and sliding doors** (#357) are door styles: `{"op":"opening.set","opening":"d1","style":"pocket"}` or `opening.add {..., "kind":"door", "style":"sliding"}`; styles `double`, `sliding`, `pocket`, `patio`, `bypass`, and `{"like":"half-glass","leaves":2}` for French doors. Direction is `door.hinge` (the jamb it slides towards) and `door.opens` (the side it runs on); `flip` changes them. Check `hs health` afterwards: `pocket-room`, `pocket-opening`, `slide-room` and `double-narrow` say what does not fit (a wide door with no wall beside it: use `bypass`). A style or flip change is never refused because the opening already stands tight against a wall. docs/format.md has the details.

**Panes, glazing bars, side lights, folding doors, shapes** (#883, #884): `"style":"three-pane"`, `{"like":"two-pane","bars":{"cols":2,"rows":3}}`, `{"like":"panel","side_light":{"side":"handle"}}` (`hinge`, `handle` or `both`), `folding` or `{"like":"folding","fold":4}`. A side light narrows the leaf, not the opening; with less than 0.80 m left the op is refused and says how wide the opening must be: give `width` first, in the same batch, if the owner wants that. `opening.set {shape: "arch"|"round"|"hex"|null, rise}` on windows and passages; take off `style` and `covering` first (`null`).

**Frosted or coloured glass** (#916): the style key `glass` (material id or `#rrggbb`) sets one opening's panes: `{"op":"opening.set","opening":"d1","style":{"like":"full-glass","glass":"frosted_glass"}}`, or on a house style `{"op":"opening_style.set","id":"bath-door","glass":"frosted_glass"}` (null: the house's glass). `frosted_glass` is built in. Openings without the key keep the house's `glass`.


**Window wells** (#890) at a basement window or door: `{"op":"opening.set","opening":"basement.walls[0].openings[1]","window_well":true}` or `{"depth":1.0,"grating":true}` (docs/format.md). `foundation` lists windows and doors under the ground without one; `rules` says when one is too deep without a grating or in the way of something.

**Move walls and rooms:** rooms drawn along a wall follow `wall.move`, `wall.move-end` and `group.move` in the same step
(`changes[].rooms` names them; `"keep_rooms":true` or `detach` leaves them). To resize a room, move a side:
`{"op":"room.move-side","room":"kitchen","side":"e","by":0.5}` (positive is outward; `side` is n, e, s, w or an edge index,
`sides:[{side,by},…]` drags a corner, `keep_walls:true` reshapes the room only). A move that would close a room is refused.
Moving one part of a straight line of walls never slants the rest: where a wall running along the move stands at the
joint, the next part stays and that wall stretches (the room outline takes a jog); with none, the whole line moves.
`detach` moves the wall alone.

**Split walls at joints:** `wall.add` with `"split":true` also splits the walls the new one meets or crosses (the editor
always sends it; without it nothing else changes). For walls already there: `{"op":"wall.split-joints","wall":"ground.walls[0]"}`
or `"floor":"ground"`. Each part keeps openings, finishes and bands; the first keeps the wall's id, the rest are appended.
`split` lists the cuts, `skipped` the joints left whole and why (inside a door or window, or a confirmed length without
`unlock`). A split-off part's length is not confirmed. One wall at one place: `wall.split` with `at` or `point`.

**Line up with the floor above or below** (#774): `{"op":"wall.align-floor","floor":"basement","with":"above"}` moves
the floor's outer walls so their outer faces line up with the outer walls of the floor `with` (`above`, `below` or a floor
id of the same building). Faces, not centre lines, as floors often have walls of different thickness. It takes walls off
by more than 5 mm and at most 0.2 m; `walls: [...]` names them instead (an inner wall is compared by centre lines, up to
1 m off). Each moves as `wall.move` does, so joined walls and rooms follow. The reply lists `moved` (with `off`, metres,
positive: this floor stood outside) and `left`, walls still off (walls in one straight line move together: the longest
wins). The result does not depend on the order of `walls`.

**Offset, extend, trim:** `{"op":"wall.offset","wall":"…","distance":1,"side":"n","chain":true}` copies a wall (and with
`chain` every wall joined end to end with it, corners mitred) to one side; `copy:false` moves them instead.
`{"op":"wall.extend","wall":"…","end":"to","to":"<wall>"}` runs an end on to meet a wall (a T junction) or a point.
`{"op":"wall.trim","wall":"…","at":"<wall>","keep":"from"}` cuts where that wall meets it and drops the other part.
Rooms follow both (room-repair, #397): an extended wall that now crosses a room from side to side splits it, and a trim merges rooms that only the dropped part kept apart, with room-repair's default choices (the change reports `rooms: {split, merged}`). A merge keeps `counts_as` when the rooms count the same in the area totals; else the kept room holds its own and its `merged` entry says `counts_as: {kept, dropped: {room: value}}`. `rooms: false` leaves the rooms alone. Walls an extend drags along at the moved end, and wall.offset, do not repair rooms yet.
Openings keep their place in the plan; one across a cut is refused, one on a dropped part needs `drop_openings`. Add
`"preview":true` (also on `wall.split`) to get `conflicts` and the result without changing anything. Rooms are not
reshaped by a trim or extend.

**Move / turn furniture:** `{"op":"move","id":"…","at":[x,y]}`, `{"op":"turn","id":"…","deg":90}` (counter-clockwise).
Things standing on it (cushions, books) don't follow; move them in the same batch. Check `query clearance <id>` before and after.

**Replace a piece with another (#724):** `{"op":"item.replace","id":"…","type":"armchair"}` or `"model":"lib:<id>"` (also
`house:<id>`, a kit name, a `.glb`), with `size`, `material` and the type's options if wanted. The id, place, `rot`, `z`, name,
`entity` and notes stay (`name` gives a new one; give it when the old name only said what the piece was); the old size, colours, options and component go. `warnings` says when it goes into a wall or
another thing or blocks a door. A confirmed size is refused without `unlock`.

**Put a kitchen together (#939):** build a run of standard cabinets with `kitchen.add {run, unit, w?, index?}`; the first
one also needs `floor`, `start` (the back corner at the run's left end seen from the front, a start in the wall or up to 0.3 m in front of it goes onto the wall's inner face) and `rot`
(0: fronts to +y, the run goes to -x). Base and tall cabinets make the floor row, wall cabinets the wall row; both stay side
by side from `start`, so the worktop and plinth follow. Change it with `kitchen.set {id, unit?, w?, …options}` (swap or
resize), `kitchen.move {id, to|by}`, `kitchen.remove {id}` and `kitchen.style {run, material?, handle?, worktop?, …}`;
the new cabinets' ids are `<run>-1`, `<run>-2` … Check with `home-studio kitchen <house.yaml>` (the parts list: cabinets,
counted, worktop and plinth lengths, notes on odd widths or cabinets out of line; `kitchen.layout {run}` lines them up).
For an L or a U (#944), build the first wall's row, then `kitchen.corner {run, side: left|right, corner?: square|diagonal|blind}`:
the corner cabinet goes into the room's corner, the row moves with it, and further `kitchen.add` at that end go along the
next wall. The worktop is one piece round the corner. Too long for the wall is refused with both lengths.

**A piece nothing in the library has:** describe it as parts with `model.add {id, spec}` (docs/format.md, Models), then
`{"op":"item.add","floor":"ground","model":"house:<id>","at":[x,y]}` in the same batch. Read `hints` in the change (wrong
size, floating parts) and fix them with `model.set`; look with `preview --focus`.

**Align, space out, mirror a selection (#210):** `select.align {ids, edge: left|right|top|bottom|centre-x|centre-y, to?}`
(`to`: `bounds` (default), `first`, `last` or `{"x":…}`/`{"y":…}`; top is +y), `select.distribute {ids, axis: x|y, mode?: centres|gap, gap?}`
(the outer two stay; with `gap` the first stays), `select.mirror {ids, axis: "x"|"y" (with `pivot`, default the selection's centre)
| {"line":[[x,y],[x,y]]}, copy?}` and `select.move {ids, dx, dy}` (= `group.move`). `edit` plans each into ordinary ops
(`move`, `turn`, `opening.move`, `opening.set` flip, `item.copy` …) against the state the ops before it leave, so the batch
stays one undo step; the reply's `selected` lists per select op how many ops it planned, `notes` and `skipped`. Items,
sensors, and doors/windows along their own wall (one that would leave it is skipped). `align` and `distribute` skip walls and
rooms. Mirroring keeps ids, turns rotations (`"x"`: rot → -rot), facings and a lamp's `out`, and flips a door's hinge and/or
swing as the mirror reverses them; `copy:true` adds mirrored copies with new ids and no HA binding.
Shapes mirror where the file can say it: kitchen units and `hob` end, closet `sensor_doors`, pergola `open`, `parts`, house
models (a `<id>-mirrored` model is added) and corner sofas (width and depth swap). A library model with a left and a right keeps
its shape and is listed in `notes.kept`: tell the owner.
**Walls and rooms** (`ids` with rooms or walls of one floor): their doors, windows, faces, electrical points and the things
standing in them go along (planned as `structure.mirror` and ordinary ops). A room brings its walls, walls that close a room
bring it. Refused, naming the wall or room, when a wall also belongs to a room that is not selected, when in place a wall left
behind joins the selection or a stair, floor opening, block or balcony stands there, when a copy would land on a room, and
when a confirmed value would change. A wall lying on the mirror line is not doubled by a copy. A wall keeps `from`/`to`
roles, so offsets and hinge stay and `opens`, finish sides and `bulge` turn over. Example:
`{"op":"select.mirror","ids":["ground.rooms[0]"],"axis":{"line":[[6,0],[6,4]]},"copy":true}`. Example of spacing:
`{"op":"select.distribute","ids":["cab-a","cab-b","cab-c"],"axis":"x","mode":"gap"}`. Code: `src/core/ops/select.ts`, `ops/mirror.ts`.

**Keep relationships (#213):** `constraint.add {kind: centre, opening, on: wall | room-side, room?, side?}` keeps a door or
window centred on its wall or on a room's side; `{kind: gap, a, b, axis?: x|y, distance?}` keeps two items' clear gap (the
partner of a moved item follows, on along a chain); `{kind: offset, terrace, floor, dz?}` keeps a deck's or terrace's top
`dz` above a floor's level (`distance` and `dz` default to what they are now). Each is applied at once, then after every
later op in the same batch, so an edit and its fix-up are one undo step. Sliding a centred window or raising a held
terrace is refused (release first: `constraint.remove {id}`), as is adding two constraints that cannot both hold or a gap
that closes a loop; a later edit that leaves one unmet is made and named (free editing, under `hs rules`; `--strict` refuses). `{kind: parallel, a, b, distance?}` keeps the clear distance between two parallel walls (corridor width):
the other wall moves like `wall.move`. `{kind: stair, stair, wall, distance?}` keeps a stair by a wall, `{kind: stair,
stair, other, by?}` over or under a stair on another floor. `{kind: area, room, area}` only notes a wanted area;
`room.reach-area {room, wall, area?}` moves that one wall until the room has it, or refuses (nothing else moves walls to
reach an area). `constraint.set {id, distance}` changes what a gap, parallel or stair-wall rule keeps. To move two tied
walls, give their `wall.move` ops in a row (same amount): they count as one move. A confirmed wall that would have to
follow refuses the whole batch, naming the rule. `home-studio constraints <house>` lists them with whether each holds. Ops between two constraint ops cannot
use each other's `as` aliases. Code: `src/core/constraints.ts`.

**Adding a building from a template or another file (#602).** `home-studio building import <house> <other.yaml | --template cottage> --name N [--at x,y] [--rot deg]` (or the op `building.import`). Read `dropped` and `needs` in the result.
A building imported from a file keeps a link to it (#641): `home-studio building source <house> <building>` says whether the file changed since, and `home-studio building refresh <house> <building> [--dry-run]` brings its changes in (op `building.refresh {building, text}`). Show the owner `conflicts` (confirmed measurements here, kept) and `overwritten`/`warning` (edits made here that the file replaces) before writing.

**Putting a floating piece down (#1001).** `{"op":"item.drop-down","id":"sofa"}` sets `z` so that the piece stands on the floor, balcony, deck, table top or ground under it; the reply says `on`, `z`, `by` (metres; below 0 is down) and what was `carried` along. Use it instead of working `z` out by hand.

**Making a placed garden area a drawn one (#861).** `{"op":"item.to-feature","id":"site:paving:front-step"}`: only when asked for. The reply's `notes` say what is drawn another way; pass them on. See docs/format.md.

**Making a shed a house (#746).** `{"op":"building.from-shed","item":"site:shed:old","name":"Old cottage","doors":false}`: a building in the same place with the same outer size, angle, height, materials and roof; the shed is removed. It has no door unless `doors: true`: say so to the owner. With doors the change says which `side` they went on, how far the floor was `raised` and whether anything still `covered` them; `side` and `raise: true` choose. To try a house on a spot without changing the house, make a design of a building that is not there: `alt create house.yaml <name> --building Attefall --ops ops.json` with one `building.import {name: "Attefall", template: "small-cottage", at: [x, y], rot, id_prefix: "attefall-"}`.

**Moving a whole building (#601).** `building.move {building, by|to}`, `building.turn {building, deg}` and
`building.copy {building, name, by|to}` take a detached building with everything in it and its roofs, one undo step each.
A deck or garden thing with `building: <name>` goes along (#857; set it with `feature.set` / `item.set` when the owner says it belongs).
Read the result: `belonging` (how many went), `stays` (garden things, views and sections left where they were), `raised` (floor `z` followed the
ground; `keep_z: true` stops that), `dropped` (what a copy did not get: entities, areas, certainty marks). Never move
its walls one by one to do this. Confirmed measurements need no unlock. The house itself cannot be moved
(docs/format.md, "Moving, copying and turning a building"). A building with an entry in `buildings:` (#603) stands at an
angle: its floors are in its own metres, so read and write them as if it stood straight; `building.place {building, rot}`
turns it on the site.

**Floors: insert, delete, reorder (#472).** Each floor keeps its pitch (the next floor's `z` minus its own; the top
one's: its height) and the levels restack. `floor.insert {above|below: F, id?, name?, height?, shift?}`: the floors
over it move up; the new floor takes the `facade` and `corner_boards` of the floor it is added to (the one below, else above; or pass
`facade`); under the lowest it is a basement and the rest keep their levels (`shift: true` lifts them instead).
`floor.delete {floor, force?}`: the floors over it come down. It is refused with a list while anything names it:
stairs climbing to it, saved views, sheet views, roofs on it, constraints, refs like `upper.walls[0]` or its things'
ids, HA bindings on it. `force: true` drops the list entries (a sheet view, a constraint), removes `floor` keys, puts its
roofs on the floor below and decks on its `level` back on the garden at the same height; the result's `refs` says what
happened to each. `floor.move {floor, to: n|up|down}` or `{floor, above|below: F}` reorders the file. Every op reports
`moved` (new levels) and `stairs` whose top floor changed (`now: null`: it reaches none). Code: `src/core/ops/floor.ts`.
`floor.copy {from, above?|below?, id?, name?, height?, gap?, what?, openings?}` (#630): a new floor with the walls of `from`, by
default on top of it. `what`: `outer` (its outer walls and one room, the default), `walls` (all walls and rooms) or `all`
(furniture, lamps and devices too). `openings` on the outer walls: `none`, `windows` (default for `all`) or `all`. New ids,
no Home Assistant entities, no certainty marks; stairs, voids and balconies are listed in `not_copied`. On top of a
building its roof and its sloping ceiling move up. `gap` (also on `floor.insert`) is the slab between two floors.

**Don't:** read or rewrite the YAML by hand (comments, HA bindings and ids are preserved by `edit`); drop an HA binding
without `"drop_refs":true` and the owner's say-so; write to a house you were not given.

## A planned change beside today's house (`replaces`, #935)

Do not delete what a planned change takes away: let the part replace it, and the file holds both houses (docs/format.md,
What a part replaces). A window that becomes a doorway to an extension, in one batch:

```json
[{"op": "part.add", "id": "extension", "name": "Extension", "built": false, "members": ["w-new1", "w-new2", "r-new"], "replaces": ["o-window"]},
 {"op": "opening.add", "wall": "w-east", "kind": "door", "from_start": 1.6, "width": 1},
 {"op": "part.set", "id": "extension", "add": ["ground.walls[1].openings[1]"]}]
```

Order matters: replace the old opening first, then the new one may lie over it. `drawing` draws today's house, `drawing
--planned` the planned one; look at both. When it is built: `part.set` with `built: true`, then, when the owner wants the
old things gone, `group.delete` them and `part.set` with `replaces: []`.

## Semantic commands: `do`
Say what you want and `do` works out the geometry, then emits **ordinary edit ops**, so staging, `--write --expect`, undo and
`inspect --since` all work the same way. The default is a dry run: the reply has the `ops`, the `changes` they would make and
`notes` on what was decided. Add `--ops` to print only the ops array, ready to pipe into `edit`. Examples use
`test/fixtures/semantic/house.yaml`.

```
$ hs do s.yaml centre-window west-window            # an opening's id, "main.walls[3].openings[0]", or a wall with one window
… "ops":[{"op":"opening.move","opening":"west-window","centre":2.5}],"notes":{"wall":"main.walls[3]","room":"main/living","face":[0.1,4.9],"centre":2.5,"was":1.1}
$ hs do s.yaml centre-window "main.walls[0].openings[0]" --room living     # centre within that room's face (stops at the partition)
$ hs do s.yaml centre-window partition --add --width 1.2 --room bedroom    # add a new window, centred
$ hs do s.yaml against sofa --facing tv --clear 1                          # back to the wall opposite the TV, centred on it
… "ops":[{"op":"move","id":"sofa","at":[2,0.55]},{"op":"turn","id":"sofa","deg":-30},{"op":"move","id":"cushion-a",…},…],
  "notes":{"wall":"main.walls[0]","at":[2,0.55],"rot":0,"riders":["cushion-a","cushion-b"]}
$ hs do s.yaml against bed --wall "main.walls[1]" [--along 2.5] [--gap 0.05]
$ hs do s.yaml match-pad [pad] [--floor main] [--margin 0.5]               # pad = the floor's outer-wall box, level = the floor's
… "ops":[{"op":"terrain.line.set","line":"site:terrain:house-pad","points":[[-0.1,-0.1],…],"h":0.3}]
$ hs do s.yaml against sofa --facing tv --write --expect <REV>             # apply as one batch
```

- `against` keeps the item square to the wall and facing into the room. It takes the nearest free stretch along the wall,
  checked as `query spans` would check it. Things standing on the item (cushions) move with it. `--clear` is the free depth
  required in front of the item.
- **Ambiguous (exit 5):** `error.candidates` lists the choices with ids. Examples: a wall with two windows, a wall shared by two
  rooms with different centres, `against` with neither `--wall` nor `--facing`, or two pads. Pick one and run again; `do` never guesses.
- **Impossible (exit 6):** `error.message` gives the reason, and nothing changes. Examples: "less than --clear 4 m free in front
  of sofa…: blocked by tv", a room that has no face on that wall, an opening wider than the face, or an op that fails
  validation (a window that would run into a door).
- Exit 4 means the target was not found. Exit 2 means invalid input. Exit 3 means a stale revision, as with `edit`. When
  nothing needs doing, `ops` is `[]` and the reply includes `notes.already`.

## Proposals: `propose`
When a person should decide, store the edits as a proposal instead of writing them. A proposal is bound to one revision and
holds named groups of ordinary edit ops that can be accepted separately. Examples use a copy of `test/fixtures/semantic/house.yaml`.

```
$ cat p.json
{"title":"Brighter living room","reason":"The window sits off centre and the sofa blocks the way","by":"agent","groups":[
 {"id":"window","title":"Centre and widen the west window","ops":[{"op":"opening.set","opening":"west-window","width":1.4},{"op":"opening.move","opening":"west-window","centre":2.5}]},
 {"id":"tv","title":"Remove the old TV","ops":[{"op":"item.delete","id":"tv"}]},
 {"id":"sofa","title":"Sofa to the north wall, where the TV was","requires":["tv"],"ops":[{"op":"move","id":"sofa","at":[2,4.4]},{"op":"turn","id":"sofa","deg":-30}]}]}
$ hs propose s.yaml create --expect OcF603bo… < p.json
{"version":1,"id":"brighter-living-room","title":"Brighter living room","by":"agent","status":"open","stale":false,"revision":"OcF603bo…",…}
$ hs propose s.yaml show brighter-living-room --groups window        # add --preview OUT.png for BEFORE | AFTER
… "objects":[{"id":"west-window","change":"changed","kind":"openings","floor":"main","groups":["window"],"fields":{"offset":[0.6,1.8],"width":[1,1.4]}}],"lost":[],"needs_drop_refs":false,"health":{"new":[],"resolved":[],…}}
$ hs propose s.yaml accept brighter-living-room --groups sofa; echo rc=$?
{"version":1,"error":{"code":"missing_dependency","missing":["tv"],"groups":["tv","sofa"],"message":"the chosen groups also need tv: choose tv,sofa"}}
rc=2
$ hs propose s.yaml accept brighter-living-room --groups window      # one atomic write
{"version":1,"id":"brighter-living-room","revision":"-7gaYboA…","previous":"OcF603bo…","dryRun":false,"status":"accepted","groups":["window"],"left":["tv","sofa"],…}
$ hs propose s.yaml undo brighter-living-room                        # the exact previous bytes, once
{"version":1,"id":"brighter-living-room","status":"undone","revision":"OcF603bo…","previous":"-7gaYboA…","groups":["window"]}
```

- **Do not accept your own proposal** unless the owner said so. `list` shows open ones (`--all`: decided too); `reject <id> --note "why"` turns one down.
- **Groups.** Positions (`main.walls[3]`) mean the house after the groups this one `requires`. Independent groups do not see each
  other: if one deletes a wall, the other's positions follow their own wall. A group that needs another must say so, or `create` fails.
- **Bindings.** An op that loses one needs `"drop_refs":true` as in `edit`, and accepting needs `--drop-refs` (`drop_refs_required`, exit 2).
  `lost` also lists replaced entities, with `to`; those need no flag.
- **Stale (exit 3).** `check <id>` tries it on the current revision and `check <id> --rebase` binds it there; review it again after that. A target is
  found by its id, a room's key or its unchanged content. If it is gone, changed or ambiguous, that group fails (exit 6 or 5). It is never moved
  to another object. `changed_since` names targets with an id that someone else edited meanwhile.
- **Undo** is refused (exit 3) once the house has changed again. A partly accepted proposal is decided: propose the groups in `left` again.
- **File.** `<house folder>/.home-studio/proposals/<id>.json`, `"format":"home-studio/proposal","version":1`: `title`, `reason`, `by`, `house`,
  `revision`, `status` (open, accepting, accepted, rejected, undone), `groups`, `decision`, and the recorded targets (`pins`, `targets`). Do not edit it by hand. While
  a proposal is accepted, `<id>.undo` holds the previous house file. Both can hold private house data; the folder is never packed.

## Recipes: `recipe`

A recipe does a common job in one checked step and gives ordinary edit ops, so undo, proposals and the editor work
with them. There are eight: `kitchen-run`, `kitchen-corner`, `bathroom`, `stairs`, `terrace`, `garage`, `room-devices` and `measured-floor` (`recipe list`; `recipe show <name>` for the parameters with
units, defaults and limits). Like `do`, a dry run is the default, `--ops` prints the ops, `--write --expect REV`
applies them as one batch. The reply adds `creates` (in words) and `problems` (clearance, geometry and load problems
the change would add). On `test/fixtures/recipes/house.yaml`:

```console
$ hs recipe run house.yaml kitchen-run --wall south --appliances sink,hob,fridge --length 3.6
{"version":1,"revision":"9buiXLem…","dryRun":true,"units":"m","command":"kitchen-run","ops":[{"op":"item.add","floor":"ground","type":"kitchen","at":[1.95,0.46],"rot":0,"size":[3.6,0.62,2.2],"units":6,"handle":"bar","sink":true,"hob":true,"upper":true},{"op":"item.add","floor":"ground","type":"fridge","at":[4.05,0.46],"rot":0,"size":[0.6,0.62,1.85]}],"changes":[{"op":"item.add","id":"ground:kitchen:kitchen"},{"op":"item.add","id":"ground:fridge:fridge"}],"warnings":[],"notes":{"room":"ground/living","wall":"south","side":"left","along":0.15,"length":3.6,"total":4.2,"rot":0},"creates":["a 3.6 m kitchen run (6 base units, worktop, sink, hob, wall units) on south in living","a fridge at the run's end (3.75-4.35 m along the wall)"],"problems":[]}
$ hs recipe run house.yaml stairs --wall north
{"version":1,"error":{"code":"ambiguous","message":"the stair fits 2 ways: give --up","candidates":[{"room":"ground/living","wall":"north","up":"e"},{"room":"ground/living","wall":"north","up":"w"}]}}
$ hs recipe run house.yaml kitchen-run --wall west --length 3
{"version":1,"error":{"code":"impossible","message":"no place for 3 m: the longest free wall is 2.35 m on west in living; in the way: the window at 2.5-3.9 m (sill 0.6 m)","candidates":[{"room":"ground/living","wall":"west","side":"left","longest_free":2.35}]}}
```

- **kitchen-run**: one `kitchen` item and, with `fridge` in `--appliances`, a `fridge`. Windows count by height: a sill
  under the worktop (0.91 m) blocks the run, under `--height` the wall units (`--upper auto` leaves them out), under
  1.85 m the fridge. The sink is drawn at the run's middle and the hob at one end. `--clear` (0.9 m) is kept free in front.
- **stairs**: a straight or `u` stair along an east-west or north-south wall, with `--clear` to step on and off and
  nothing where the floor above opens. The opening and balustrade follow from the stair (`notes.opening`).
- **kitchen-corner**: an L of two `kitchen` items in an inside corner (`--walls a,b` when several fit). The hob's leg takes the
  corner square and the hob is at its far end; the sink is on the other leg. `--hob-length`, `--sink-length` run from the corner.
- **bathroom**: `--fixtures` (toilet, washbasin, shower, bathtub, washer) on a room's walls with `--clear` (0.6 m) free in front;
  a shower stands in a corner. One layout of the possible ones is chosen (`notes.choice`). `--floor-material` also sets the room's floor.
- **terrace**: a `terrace` or `deck` feature against an outer wall, level with the floor, centred on the door; steps above
  0.2 m, a railing from 0.5 m. Sloped ground needs `--height`. North-south and east-west walls only.
- **garage**: a detached building (`--side`, or `--at` with `--faces`), its car opening (a sectional garage door, with `--entity` a lift device in it),
  a side door and a roof, on clear ground with a `--apron` (5 m) drive.

- **room-devices**: what one room needs, `--devices` as `kind`, `kind:count` or `kind=entity_id` (`kind:2=id+id`):
  `lamp` (ceiling, along the longer axis), `switch` and `thermostat` (beside the door on the handle side; `--door` when
  several), `socket` (spread over the wall 0.1 m clear of doors and windows), `smoke` (ceiling, 0.5 m from walls, drawn as
  a small box named "Smoke alarm"), `motion` (corner farthest from the door), `leak` (at a wet fixture). Only the entity ids
  you give are written; never make one up. `notes.unbound` lists what was placed without one and `notes.commissioning` what
  `commission` still finds unbound in the room. `commission` does not match switches, sockets, sensors or the alarm yet.
- **measured-floor**: a whole floor from measured rooms (inner sizes), on a new or empty floor. One wall between
  neighbours, outer walls round the rest, room outlines on the wall centre lines (so an inner size is the outline less
  half of each wall). No wall stands in a measured room: where a thick wall ends on a thinner one it gets `extend: false`. Each room after the first is placed by `east_of`/`west_of`/`north_of`/
  `south_of` another (`align`, `shift`, `wall` for that wall's thickness) or by `at` (its inner south-west corner).
  Openings are given per room: `wall` n|s|e|w (`edge` on an L shape), `at` from that wall's west or south inner corner to
  the near side, `width`. An opening given from both sides of a wall is one opening if the numbers agree. Contradictions
  (two places for a room, a gap that is not the wall, overlaps, a small step in one face, `--overall-width`/`--overall-depth`
  that do not add up) are refused with the numbers. Everything is marked `guessed`; with `--measured yes` (only when the
  owner measured the values) it is `confirmed`, except what rests on a thickness you left out (give `--inner` and `--outer`).

```console
$ hs recipe run house.yaml measured-floor --floor loft --inner 0.12 --outer 0.3 --rooms '[
    {"name":"Living","width":4,"depth":3.6,"openings":[{"kind":"door","wall":"s","at":0.5,"width":0.9,"hinge":"w","swing":"in"}]},
    {"name":"Bedroom","width":3,"depth":3.6,"east_of":"living"}]'
$ hs recipe run house.yaml room-devices --room living --devices lamp=light.living,switch,socket:4,smoke
```

These recipes only add: nothing already in the file moves, so `confirmed` measurements stay.

`--room`, `east_of` and the others take a room's key or its written name in any case; two rooms that match are refused.
A house with a problem of its own is refused before anything is planned.

Exit codes are those of `do`: 5 ambiguous (`error.candidates`), 6 impossible (the message says what is missing or in
the way), 3 stale revision. Code calls `planRecipe` / `runRecipe` in `src/core/recipes/`.

## The design rules: `hs rules house.yaml`

**Free editing (#914).** `edit` (and the MCP tools) make a change that breaks a design rule instead of refusing it: a door
or window pushed off its wall or into another wall (`opening-host`) or over another (`opening-overlap`), with less than 10 cm of wall to another wall, its wall's end or the next one
(`opening-clearance`, a warning), a wall moved past
the end of a neighbour (the neighbour stays and their corner opens: `wall-joint`) or over the whole room beside it (the room stays, under
the one that grew: `room-overlap`), a constraint that no longer holds (kept,
left unmet: `constraint`). The JSON's `breaks` lists what the change added, and each is also first in `warnings` (also
with `--preview`, and in the MCP tools' results, which the chat uses): never leave one unmentioned; fix it in the next batch
or tell the owner.
`--strict` refuses such a change, as before. Locks, confirmed measurements, sliding a held value directly, malformed
batches, a wall of no length and a file that would not load are refused either way. A door or window off its wall is built
where it fits nearest (at the wall's end); the file keeps its own place.

One check against the house's design rules, the same list as **Check the house** in the editor, with `--json` and exit 2 when there are errors. `--list` shows the rules with their level (`error`, `warning`, `off`) and the number each goes by. Nothing runs it by itself: run it when a round of edits is done. Change a rule with `{"op":"rule.set","rule":"walkway","level":"error","limit":"70 cm"}` (`null` puts back the usual) and leave one result out with `inspect.ignore` and its key; both are the owner's choices, so ask first. A rule the house changed holds for `tour`, `check` and `health` too: off leaves its findings out, an error is `high`, a warning `medium`. Code: `src/core/rules.ts` (the table), `src/core/rule-check.ts`.

## The inspection tour: `hs tour house.yaml`

Geometric faults, worst first: things floating or in each other, stairs that miss their floor, ground through a floor, holes in the envelope, blocked doors and walkways. `-o DIR` adds a picture of each. Leave one out with `inspect: {ignore: [...]}` or `--ignore`. `check` and `health` leave out what the house's `inspect: {ignore}` names too and print how many they set aside (`setAside` in `--json`); errors and `check --strict` are not affected.

The garden is checked too (`site.outdoor` and drawn hedges, fences and garden walls; findings have floor `site`, except a blocked door, which has its own floor): a thing in an outer wall or a building, two solid things in each other, something in front of an outer door, a garage door or a gate, something wholly outside `site.parcel` (only when there is one), and something that leaves less than 60 cm of a `path` or `driveway` feature. Ordinary garden overlaps are not faults: crowns over things (only the trunk is solid), planting in planting or against walls and fences, things on paving, decks and flowerbeds, a chair at a table, a thing resting on another, parasols, pergolas, a car on a drive. Not checked: the plants of `site.plantings`, retaining walls, and paths drawn only as `paving` things. Code: `src/core/inspect/garden.ts`.

## Incremental context: `inspect --since REV`
After any edit (or another writer's change), ask for the delta instead of re-reading: `hs inspect v.yaml --since <old revision>` returns
`{since, result:{mode:"delta", counts, added, changed(with was bounds), removed, rooms, warnings:{total,new}, truncated}}`; lists hold at most `--limit` (20).
Added and changed carry refs for the current revision. Undo is just another delta (back to the earlier state; same bytes = same revision).
An expired, unknown or foreign (another file's) revision returns `{mode:"full", reason:"expired|unknown|foreign", ...summary}`: refresh from it.
Past summaries (24 newest revisions, each a hash and bounds per row) live in `$HOME_STUDIO_CACHE` or `<os tmpdir>/home-studio-revisions`, never in the repo or ~/.config. `inspect` and `edit` record them.
Measured on small-villa, moving one sofa: delta 590 B vs 13.5 KB for re-reading every row (+359 B summary), about 23x smaller.

## Numbered views, ID maps and elevations

Plans, site plans and elevations need no Chrome; 3D pictures do. Outputs from `examples/small-villa` (trimmed with `…`); no file is overwritten.

```console
$ hs preview house.yaml --view plan --focus kitchen --marks --idmap ids.png --out kitchen.png
{"file":"kitchen.png","bytes":57109,"width":606,"height":659,"pxPerMetre":86.71,"floor":"ground","view":"plan",
 "focus":"kitchen","extentMetres":[4.5,-1.5,11.5,6.1],…,"revision":"Y6AWmSxoA5-e2tVjtxdVlZ46uOCSIFko5827eZQQzBo",
 "legend":"kitchen.marks.json","marks":[{"n":1,"id":"ground.walls[7].openings[0]","kind":"door","name":"Bathroom door"},…,
 {"n":7,"id":"ground:fridge:fridge","kind":"device","name":"fridge"},…],"idmap":{"file":"ids.png",…},…}
```

The ids are the ones `inspect` and `edit` use. `n` is fixed by the house revision, the crop (`--focus` or
`--bounds=x0,y0,x1,y1`) and `--mark-kinds` (default `items,openings,stairs,sensors`; also `walls,rooms`), not by the
image size. At most 40 are labelled (`--max-marks`); the rest are counted and can leave gaps in the numbers:

```console
"unlabelled":{"count":36,"ids":["ground.walls[2].openings[1]",…],"hint":"narrow with --focus <room or item> or --bounds=x0,y0,x1,y1, …"}
```

The legend file records the view, crop, floor, revision and the image's size and SHA-256. With `--idmap` it also
maps each flat colour to an object (`"#3c6ef2":{"id":"kitchen","kind":"room"}`); black is nothing. An object wholly
under others has an entry but no pixels.

"Move 7" goes straight into an edit: write `"#7"` as the target and name the image's legend. `marks` is the compact
lookup, to check what a number is first:

```console
$ hs marks kitchen.marks.json --house house.yaml 7
{"version":1,"legends":[{"image":"ykTPLV4HayXv","view":"plan","floor":"ground","revision":"Y6AWmSxo…","stale":false,
 "marks":{"7":["ground:fridge:fridge","device","fridge"]}}]}
$ echo '[{"op":"move","id":"#7","at":[5.2,4.1]}]' | hs edit house.yaml --legend kitchen.marks.json --image kitchen.png
{"version":1,…,"dryRun":true,"changes":[{"id":"ground:fridge:fridge",…}],"resolved":[{"ref":"#7","n":7,"id":"ground:fridge:fridge",…,"image":"ykTPLV4HayXv"}]}
```

`--image` is optional and proves the legend is the one of the picture you are looking at. With several `--legend`
flags write `"#7@ykTPLV"` (6 or more characters of the image hash). Nothing is guessed: an unqualified number over
two images is `mark_ambiguous`, another image's legend `mark_image`, a number the image does not show `mark_unknown`
(all exit 2), and a house changed since the image was drawn is `mark_stale` (exit 3; render again). A matched legend
stands in for `--expect` on a dry run; `--write` still needs it. A number that resolves to an index id
(`ground.walls[2]`) is refused after an earlier operation that may renumber it. The MCP tools do not take `#7` yet.

The site plan takes the same `--marks`, `--idmap` and `--bounds`; it labels `features` and `items` (outdoor
things), legend `floor` is `site`, and the house is black in the ID map. MCP `preview` with `floor: "site"`,
`marks: true` works too.

In 3D (`preview --floor ground --marks`, no `--view`) `items`, `openings` and `stairs` are numbered top to bottom,
only where the fixed camera actually sees them; the rest are counted in `hidden` (behind walls, above the cut, out of
frame). The picture under the badges is the unmarked preview. Numbers hold for the same house, `--floor` and
`--focus`.

`--xray` (3D) draws walls, roofs, doors and windows see-through, so the furniture behind them shows; with `--marks`
what is behind them counts as seen. It works with `--floor all` too (without marks).

`--idmap FILE` also works in 3D (`.png`) and in elevations (`.png` or `.svg`), with the same legend as the plan's:
the same frame as the picture, each object one exact flat colour, black elsewhere, nothing smoothed or lit. In 3D it
has `items`, `openings` and `stairs` of the floor (not the garden), only those with at least one pixel. A thing seen
through a pane of glass has its own colour, the pane its window's where nothing is behind it (`--marks` looks through
glass too). With `--xray` what is
see-through (walls, and so doors and windows) has no colour. In an elevation it has the wall face, its openings and
the things against it, drawn as the boxes the picture shows. There are no depth maps.

### The card on made-up states

What would the dashboard show with the kitchen lit and the front door open? `--states FILE` draws the house with the
dashboard card's own viewer, on states you write. It never contacts Home Assistant and does not read the saved
connection, also when one is set up.

```yaml
# evening.yaml: a scenario file (docs/automations.md); its timeline and expectations are not used here
date: 2026-10-10        # default today
start: "20:30"          # default 14:00
weather: cloudy         # clear, cloudy, rain, snow; or give a weather.* entity below
states:
  light.kitchen_spots: on
  light.reading_lamp: {state: on, attributes: {brightness: 90}}
  binary_sensor.front_door: on          # open
  sensor.living_room_temperature: 23.4
```

```console
$ hs preview v.yaml --states evening.yaml --shot floor:ground --shot cook=room:kitchen --layers lighting,temperature --out shots
{"view":"card","width":1280,"height":960,"profile":"studio","simulated":true,"shots":[{"name":"floor-ground","of":"floor:ground","file":"shots/floor-ground.png",…},
 {"name":"cook","of":"room:kitchen","file":"shots/cook.png",…}],"states":{"file":"evening.yaml","date":"2026-10-10","time":"20:30","weather":"cloudy","set":4,"unknown":[],"ignored":[]},…}
```

- `--shot [NAME=]WHAT`, once per picture, all from one browser start: `all`, `outdoor`, `floor:ID`, `room:KEY` (or
  `room:FLOOR/KEY`), `item:ID`, `view:ID` (a saved view, with its own layers, cutaway and building) or
  `camera:FLOOR:x,y,z,tx,ty,tz[,FOV]`. With a lens FOV it stands exactly there, and in a room shows the ceiling, as `--camera`
  does; without one it is the card's own camera, which keeps to the plot and shows a floor cut open. Several need `--out FOLDER`; for one, `--out x.png` with `--shot`, `--floor` or `--focus`.
  A `camera:` inside a wall, a plant, a neighbour's building or the ground is refused, with what it stands in; `--anyway` draws it.
- A lamp's light is as Home Assistant says it: `{state: on, attributes: {color_mode: rgb, rgb_color: [255, 0, 0]}}`,
  `{color_mode: color_temp, color_temp_kelvin: 2200}`, `{color_mode: rgbww, rgbww_color: [0, 0, 0, 0, 255]}` (red, green, blue,
  cold white, warm white). In a picture an effect stands still; one whose look is not known has its name on a tag.
- A blind half down is `cover.x: {state: open, attributes: {current_position: 50}}` (0 is closed).
- What the file leaves out: lamps off, doors shut, blinds up, rooms 21 °C. Other sensors have no state, and the
  `availability` and `problems` layers say so.
- A state the card could not show (`light.x: bright`, a sensor that is not a number) is refused by name before
  anything is drawn. An entity the house does not use is named on stderr and in `states.unknown`, and changes nothing.
- `--layers` is `lighting` (default), `temperature`, `availability`, `problems`. `--profile draft` is quickest and
  repeats exactly while it neither rains nor snows. Passing cars and media cover pictures are left out. Existing files are never replaced.

### What overlaps or blocks what

```console
$ hs preview house.yaml --floor main --collisions --out collisions.png
{"file":"collisions.png",…,"floor":"main","view":"plan",…,"legend":"collisions.marks.json",
 "marks":[{"n":1,"id":"wardrobe","kind":"item","name":"box"},{"n":2,"id":"main.walls[1]","kind":"wall","name":""},…],
 "collisions":[{"kind":"door-swing","a":"front","b":"chest","metres":0.4,"severity":"high","reason":"…","n":[6,5]},
  {"kind":"overlap","a":"crate-a","b":"crate-b","metres":0.3,"severity":"high","reason":"…","n":[3,4]},…]}
```

The plan is faded and only the things involved are highlighted and numbered; a blocked door also shows its swing and
way through, dashed. `--collisions` implies `--view plan` (`--floor site` works too) and takes `--focus`, `--bounds`,
`--pixels` and `--layers`, not `--marks` or `--idmap`. Without `--focus` or `--bounds` the frame grows to hold all that
is highlighted. The pairs are the inspection tour's findings (`tour`), so what
`inspect: {ignore: [...]}` sets aside is left out; floating things, windows, stairs and terrain are the tour's alone.
`kind` is `overlap`, `door-swing` (swing, way through, two doors, a leaf into a wall), `walkway` (no 60 cm free way)
or `inside-wall`. `metres` is how deep one goes into the other; for a walkway indoors it is `null` (the reason says
what is in the way; `b` is `null` when it is only too narrow), in the garden how much too narrow. With nothing found
the picture is still written and says so. `"#3"` from this legend works in edits like any mark. MCP `preview` takes
`collisions: true` and, in 3D, `xray: true`.

A wall from one side, with sill, head and item heights above the floor (`z0`, `z1`) and `left` in metres from the
left end of the face as you see it. The face includes the corners. `offset` is the opening's, from the wall's `from`.

```console
$ hs preview house.yaml --view elevation --wall 'ground.walls[1]' --side w --marks --out east.png
{"file":"east.png","bytes":43515,"width":857,"height":417,…,"face":{"length":8.3,"height":2.5},"objects":[
 {"id":"ground:washer:washer","kind":"device","name":"washer","left":0.3,"width":0.6,"z0":0,"z1":0.85,"gap":0,"n":1},…,
 {"id":"ground.walls[1].openings[1]","kind":"window","name":"window","left":1.55,"width":0.8,"z0":1.3,"z1":2.1,"offset":5.8,"n":3},…],
 "legend":"east.marks.json","approximate":["drawn with a flat top: roof gables are not shown","lamps are not drawn"],…}
```

Items within 0.15 m of the face are listed (`gap` is the distance). Floor coverings, lamps, sloped ceilings and
gables are not drawn.

## The owner's spatial instructions (`annotations`, P5 #314, first slice)

The owner can draw circles, arrows and notes on the model in the editor's task drawer ("Instructions for agents"),
each with a written instruction. They are saved beside the house (`<house>.annotations.json`, in a project folder
`private/annotations.json`), never in the house file. `hs annotations house.yaml [--json]` lists the open ones
(`--all` the done ones too, `show a3` one with its camera): the text, shape and coordinates in metres, the camera, the
revision it was drawn on (`stale`: the house has changed since) and each target: `ok` or `changed` with `now`, its
current ref (it follows the same object by id, key or unchanged content), or `missing` / `ambiguous`. A missing target
is gone: ask the owner; never act on another object in its place. Read-only: the owner marks them done in the editor.

## Benchmarks
`bun tools/bench-agent.ts [scenario] [--json]` replays scripted agent sessions (villa with and without `--since`, tracing, kitchen, hillside, fake-HA commissioning, broken-project repair, and each recipe against the same job by hand) and prints correctness, unintended edits, calls, ops, response bytes, previews and time. The baseline is `test/fixtures/bench/baseline.json` (`--update` rewrites it); `test/bench-agent.test.ts` compares exactly except bytes (±10%); time is never compared.

Recipes against the same job by hand (by hand is given the right coordinates without retries):

| Job | Calls by hand / recipe | Response bytes by hand / recipe |
| --- | --- | --- |
| Kitchen run and fridge | 7 / 4 | 2943 / 4035 |
| Bathroom (three fixtures) | 6 / 4 | 2511 / 3831 |
| Corner kitchen | 6 / 4 | 2419 / 4005 |
| Terrace | 6 / 4 | 2487 / 3185 |
| Garage | 6 / 4 | 3607 / 5844 |
| Stairs with opening | 9 / 4 | 8831 / 4172 (4760 + 810 of the by-hand bytes are `edit --help` and `edit --help stair.add`; 42817 before the family help, #443) |

A recipe saves calls and the geometry work, not always bytes: `recipe show` (about 2 kB) and the reply's notes add some.

## Sun study (`sun`, H6 #265)

`bun src/cli/main.ts sun <house.yaml> [--date YYYY-MM-DD[,..]] [--lat N --lon E] [--north DEG] [--tz ZONE|H] [--json]` prints, per outer-wall window,
the hours of direct sun on a day (default: the four equinox/solstice dates). Location comes from `site.geo` (set with `{"op":"site.set","geo":{"lat":59.32507,"lon":18.07078,"north_deg":12}}`; the old `site.latitude`/`site.longitude` still load), else `--lat/--lon`.
`--tz Europe/Stockholm` gives clock times with daylight saving; a number is a fixed UTC offset (default: longitude/15, rounded, no daylight saving).
A window is lit when the sun is above the horizon, in front of the facade and not blocked by the house's own walls (angled ones too) or roof slopes (overhangs).
One ray from the middle of each window, sampled every 10 minutes, so part of a window can be in sun while it counts as shaded; dormer and roof windows are not listed. Sun in more than one stretch is printed as `in 2 spells: …` (JSON `spells`, beside `first` and `last`). Plan +y is north unless `--north` gives its compass bearing.
Not modelled yet: gable triangles, balconies, dormers' own roofs, terrain, neighbours, terrace shade, weather/production.
The editor's Live view has the same study under "Sun and time": date, time slider with sunrise and sunset, and hours per window of the viewed floor, in the browser's time zone (+y north).
Code: `src/core/solar.ts` (NOAA position, sunrise/sunset, time zones), `src/core/sun-study.ts`, `src/cli/sun.ts`, `src/app/render-sun.ts`.

## Sun on beds and lawns (`sun --beds`, #1015)

`bun src/cli/main.ts sun <house.yaml> --beds [--year YYYY] [--lat N --lon E] [--north DEG] [--json]` prints for each `bed` and `lawn` in `site.features` the hours of direct sun a day in each month, and its class in the growing season (May to August; November to February in the south): **full sun** from 6 h a day with at least 2 h of them in the middle of the day, **part shade** from 3 h, **shade** below. The hours are the RHS's for midsummer; here they are held against the season's average. The middle of the day is the 6 hours round the time the sun stands highest: `midday` on each place says how much of `season` falls there. The north side of a low house gets 6 h and more of low morning and evening sun in a Swedish summer and none at midday: that is part shade. Sources: docs/garden-plan.md, Sun classes.

**Modelled under a clear sky from what is drawn, not measured.** JSON says `basis: modelled`; say so when you pass the numbers on.

- **How**: every 7th day, every 15 minutes, at about a dozen points over a bed (two dozen over a lawn, none under the house or on paving, decks, ponds and beds). The number is the average; `least` and `most` are its darkest and sunniest point. The sun counts from 5° over the horizon: lower it is weak and nearly always behind something that is not drawn. `sun_up` is the most there could be.
- **In the way**: walls, roofs, the building round a home, `site.context` neighbours, the ground, and trees, bushes (planted by a brush too) and hedges. `plants_take` is what the last three take of the season's hours. Not fences, garden walls, sheds, pergolas, balconies or trees off the drawing, so a bed by a high fence gets less than it says.
- **Leaves**: a crown is solid in leaf. A bare deciduous tree or bush lets 70 % of the sun through (a rule of thumb), with the leaves of the simulated seasons (bare from late November to early April). Spruces, pines, columns, balls and hedges stay solid.
- **In the bed**: its own bushes and a hedge wholly in it do not shade it; a tree in it does.
- **Windows, terraces and the sun sensors for HA are not changed**: trees and hedges do not shade them. `solar` has its own trees (solid all year).
- **Time**: 12 beds, a lawn and 163 garden things take about 2 s.
- The conditions beside the sun, `site.climate` and a bed's `soil` and `moisture`: docs/format.md, Growing conditions. Never work out the zone from the position: ask the owner, who reads it at https://zonkartan.se/.

Code: `src/core/garden-sun.ts` (`gardenSun`, pure), `src/core/crowns.ts` (shared with `solar`), `src/core/climate.ts`.

## Solar panels: shade and yield (`solar`, #962)

`bun src/cli/main.ts solar <house.yaml> [--date YYYY-MM-DD[,..]] [--lat N --lon E] [--north DEG] [--tz ZONE|H] [--json]` prints for each group of panels (`solar:` on a roof) what shades it hour by hour and what it would make under a clear sky, on the dates (default: solstices and equinoxes) and over the year of the first date: the share in the sun by month and hour, kWh a month, what takes the most and which panels lose most. The options are those of `sun`.

**Modelled, for a clear sky all the time.** Left out: clouds, dirt, snow, heat, and what one shaded panel does to the others in its string. Numbers have two digits because the model deserves no more.

- **Sky**: the simplified Solis model (P. Ineichen, *A broadband simplified version of the Solis clear sky model*, Solar Energy 82, 758-762, 2008) with pvlib-python's usual air (aerosol 0.1, 1 cm of water, sea level). On the slope: the direct sun by its angle, an even sky and 0.2 back from the ground.
- **Panels**: `peak_w` a panel, else 200 W/m² (20 %), less 14 % for the inverter and cables (PVGIS's starting value). Nine points on each panel; a shaded point loses the direct sun only.
- **In the way**: walls, roofs, parapets, the building round a home, chimneys, dormers, `site.context` neighbours, the ground, and trees and bushes by height and crown (solid, also in winter). Not hedges, fences, balconies or other garden things.
- **How near it is**: the sky model gives pvlib's published test values to six digits. On level ground at 59 N 17 E it is within 8 % of NASA POWER's clear-sky climatology (2001-2025) in every month and 2 % over in the year; its direct sun alone is up to 20 % off in a month. A south roof at 40° gets about 1700 kWh a kW and year with no cloud at all; with the clouds NASA has there (0.70) about 1190, a little over the 800 to 1100 the Swedish Energy Agency gives for Sweden. So a real year is roughly two thirds of what is shown.
- **Time**: a year takes about 0.1 s with 600 things in the way (16 panels); the editor works it out beside the page.
- **Editor**: **Studies ▸ Solar panels: shade and yield** shows the same, with a time slider shared with the Realistic view; in 3D shaded panels are darker. In Live a line compares the groups' `entity` with a clear sky now.

Code: `src/core/solar-yield.ts`, `src/cli/solar.ts`, `src/app/solar-{study,live,words}.ts`.

## Cut and fill: `cutfill`
`hs cutfill before.yaml after.yaml [--boundary B] [--step 0.25] [--depth 4] [--zones] [--swell F] [--shrink F] [--json]` compares the two houses' solved ground inside a boundary and reports excavation (cut) and fill separately in m³, with net, area, grid resolution and an error estimate. Read-only. Pure core: `src/geom/cut-fill.ts`.

- **Boundary** `--boundary`: `"x,y;x,y;x,y"`, `plot` (default: the second house's plot), `lawn` (all lawns), or `feature:<id|name>` (a site feature's outline; a line such as a path is taken at its width). JSON `boundary` is one polygon, or a list of pieces for a region.
- **Retaining walls and accuracy:** a wall (#160) is a breakline. Cells whose height change is not planar, changes sign (the cut/fill line) or is crossed by a wall are quartered up to `--depth` times (default 4: 0.25 m cells reach 1.6 cm), and a piece on a wall is cut exactly along it. `errorEstimate` is |V(step) - V(2 step)| with both runs adaptive, so it now measures what is left after refinement; `--depth 0` gives the plain grid. `leaves` counts the pieces evaluated.
- **Revisions:** `hs cutfill house.yaml --from git:<rev>` compares the house as committed at that git revision (`git show`) with the file now. Revisions stored for `inspect --since` keep summaries, not text, so a plain `--from REV` is refused.
- **Zones** `--zones`: also splits the boundary by site feature type in priority order (terraces, paving, decks, pools and water, beds, paths/driveways/roads, lawn) and `rest`; zones are disjoint and add up to the whole.
- **Swell/shrink** `--swell 1.25 --shrink 0.9` (default 1): `volumes` gives cut as bank/loose/compacted and the fill as compacted, bank and loose; `haul` is the net quantity to move off site (export, positive) or bring in (import), in bank m³ and loose m³. Fill needs `fill / shrink` bank m³; haul = cut - that.
- **Editor**: **Studies ▸ Cut and fill** compares the ground with the house as last saved, with the same ground without its flat areas, or with an earlier version (an alternative on show: with the house itself): the numbers of `cutfill --zones`, no swell or shrink. Both call `sitesCutFill` (`src/geom/cut-fill.ts`).

## Path and driveway profiles (`query ... profile`, F4 #249)

A `path` or `driveway` may carry a vertical profile: `profile: {stations: [{at: 0, z: 0}, {at: 12, z: 0.9}, {point: 3, z: 1.2}], max_slope: 8, landings: [{at: 12, length: 1.5}]}`.
`at` is metres along the centre line (bends and rounded corners count along the curve), `point` an index of `points`; `z` is the height above `site.grade`, linear between stations; a landing is a flat stretch (z defaults to the profile's there); `max_slope` is in percent.
`bun src/cli/main.ts query <house.yaml> profile <path id|name> [--step 1] [--json]` prints chainage, z, slope % and violations (rows at every `--step` m and at each station, landing and point). Outside the first and last station the path follows the solved terrain.
With `site.terrain` the graded stretch is also a ground control (the centre line and both edges, so the ground is level across the path) and the terrain meets it with side slopes. Edit with `feature.add` / `feature.set` (`profile`, `widths`; `profile: null` removes it; one undo each). `profile.runout` (m, default 3 in the report): past the first/last station the path eases from the end height onto the ground, so the end is not a step or a false max_slope violation; with terrain the solver already blends the ground, so a terrain run-out is opt-in (`runout` > 0 adds easing controls). `widths: [{at|point, width}]` (path, driveway, road) varies the width along the line, linear between stations (the 3D mesh, kerb strips, plan, drawings, DXF, picking, footprint, cut and fill zones and suggested retaining walls all follow: `src/geom/path-outline.ts`). `health` warns `path-too-steep` per path with each stretch and the slope found. In the editor: the inspector's Slope section (figures and profile; "Shape along its length" for the draggable side view, stations, landings and the limit, #460) and width handles on the plan (`src/app/panel-path-shape.ts`, `tool-path-width.ts`). The editor writes the same keys entry by entry, so comments stay. Not yet: cross-slope, retaining walls generated beside a path. Code: `src/geom/path-profile.ts`.

## Spatial audio (`audio`, Q3 #325, first slice)

`bun src/cli/main.ts audio <house.yaml> [--floor F] [--room R] [--states f.json] [--json]`: speakers are devices (or furniture) with `kind: speaker`, listening positions are devices with `kind: listening` (see docs/format.md, Devices). Per listening position, for the speakers in its room: distance (3-D), angle from its facing (positive left), the speaker's off-axis angle, and blocked paths (a wall, naming its `src`; a door/open passage is clear, a window is not; or an item taller than 1.2 m, naming it). Per stereo `pair`: included angle (ideal ~60°), L/R distance difference, time offset (ms at 343 m/s) and level difference (dB, inverse distance). All of it is labelled an estimate. `--states` reads media_player states (a map, a list of `{entity_id, state, attributes}` or `{states: [...]}`) and prints them in a separate "Reported by Home Assistant" section (`reported` in JSON), never mixed in. Plan overlay: `drawing <house> --floor F --audio --out x.png` (layer `audio`, off by default). Code: `src/core/audio.ts`, `src/cli/audio.ts`, `src/export/audio-plan.ts`.
Set them with commands: `device.add`/`device.set` take `facing` (degrees ccw from east) and `height` (m) on a speaker or a listening position, `pair` and `role` on a speaker (null removes); `turn` turns the facing too. In the editor: the Devices tool places them and a selected one shows its Sound section and lines on the plan (docs/ui-menus.md). The editor's Sound section shows what Home Assistant reports about a bound player apart from the estimates (state, volume, muted, source, group), from the dev server's read-only snapshot (src/app/audio-states.ts); it never controls a player, and the snapshot leaves out what is playing (title, artist, app, picture).

## Sensor coverage (`coverage`, H5 #264, first slice)

`bun src/cli/main.ts coverage <house.yaml> [--floor F] [--kind motion|camera] [--threshold PCT] [--cell M] [--json]` reports per room the share of floor
that motion/presence sensors and cameras see: a fan clipped by field of view and range, blocked by walls (doors open, windows block).
Rooms under the threshold (default 80 %) get the best wall/corner position for one more sensor. Sensors: `floor.motion[]` entries
(`at`, `room`, optional `kind: pir|mmwave`, `fov`°, `range` m, `facing`°) and devices of `kind: camera` (`at`, optional `fov`, `range`, numeric `facing`, else `rot`).
Defaults: PIR 90°/7 m, mmWave 120°/6 m, camera 100°/10 m; no facing means toward the room's middle. Angles run counter-clockwise from east.
Output lists its assumptions (2D, no furniture/height, doors open). Not yet: lighting, contact placement, vacuum access, multi-floor. Wireless: below.
Set them with commands, never by hand: `{"op":"sensor.set","sensor":"ground.motion[0]","kind":"mmwave","fov":120,"range":5,"facing":90}` (also on
`sensor.add`, except `kind`, which there means motion|leak|power) and `{"op":"device.set","id":"<camera>","fov":90,"range":8,"facing":225}` (also
`device.add`). `fov` is over 0 to 360, `range` over 0 to 100 m, `facing` is stored as 0..360; null removes a key and the default applies.
In the editor: **Studies ▸ What sensors and cameras see**, or a selected sensor's Coverage section, draws it on the plan (docs/ui-menus.md).
Code: `src/core/coverage.ts`, `src/cli/coverage.ts`, `src/app/coverage-overlay.ts`.

A presence radar's people (#967): `{"op":"sensor.set","sensor":"ground.motion[0]","at":[2,0.1],"facing":90,"targets":[{"x":"sensor.radar_target_1_x","y":"sensor.radar_target_1_y"}],"zones":[{"rect":[-1,0.5,1,2],"entity":"binary_sensor.sofa_zone"}]}`
(zones in metres from the radar: right, then out; `null` takes either away). Who is in which room by Bluetooth: `{"op":"people.set","people":[{"entity":"person.anna","where":"sensor.anna_phone_area"}]}`, the whole list, or `null`.
Only sensor names go in the file: never write where a person is (docs/format.md).

### Radio coverage (`coverage --tech`, #589)

`bun src/cli/main.ts coverage <house.yaml> --tech wifi|wifi24|wifi5|wifi6e|zigbee|thread|radio [--floor F] [--cell M] [--weak DBM] [--measured f.json] [--png out.png|--svg out.svg] [--json]`
estimates signal through walls: log-distance path loss per band plus a loss for every wall, window, door and slab on the straight line
(classes and defaults: docs/format.md, Radio coverage). Per floor and technology: per room best/mean/worst dBm and weak share, the weakest
cells, Wi-Fi clients' level; for Zigbee/Thread the mesh: routers by fewest hops to the coordinator/border router (ties: strongest weakest
link), end devices on their strongest usable parent, and every device with no route above `weak` flagged (also "no coordinator").
`--tech radio` (or `wifi`) takes every technology (band) present. `--png/--svg` draws the heat map over the plan (one technology; one file
per floor with `-<floor>` when several). `--measured` reads a JSON file exported from Home Assistant (a list of `{device|entity, rssi?, lqi?}`,
`{devices: [...]}` or a map by device; HA-like `{entity_id, attributes: {rssi, lqi}}` too) and prints model vs measured per device, the
median offset per technology as `radio: {offset: {...}}` to add, outliers over 8 dB, and with 4+ samples whether walls look heavier or
lighter than the table. LQI-only samples become a rough dBm (-95 + LQI × 55/255). It reads the file only; it never contacts Home Assistant.
Set radios with `device.add`/`device.set` (`kind: access_point|router|coordinator|border_router`, `radio`); a wall's or slab's `radio:` is a plain file edit for now.
Not modelled: reflections, furniture, people, interference, antenna patterns, oblique crossings. Code: `src/core/radio.ts`, `src/core/radio-spec.ts`,
`src/export/radio-plan.ts`, `src/cli/coverage.ts`.
**Editor**: **Studies ▸ Wi-Fi, Zigbee and Thread reach** draws the floor shown and gives a room table: the numbers of `coverage --tech radio --floor F` (`src/app/study-estimates.ts`).

### Radio map (`mesh`, #968)

`bun src/cli/main.ts mesh <house.yaml> [--from map.json] [--snapshot ha.json] [--place ADDRESS=ID] [--remove] [--json]`

The real Zigbee links, beside the estimate above. **Home Studio never starts a scan and never talks to Zigbee2MQTT or ZHA**: the person saves a file and gives it.

- **Zigbee2MQTT**: its network map of the type `raw`. Send `{"type": "raw"}` to `zigbee2mqtt/bridge/request/networkmap` over MQTT and save the answer on `zigbee2mqtt/bridge/response/networkmap` (whole, or its `value` alone). The network is slow while it is made. Its Network page draws the map but has no button that saves this data; graphviz and plantuml are drawings and are refused.
- **ZHA**: the answer to the websocket command `zha/devices` (whole, or its list alone). It has neighbours and routes from ZHA's latest look at the network.

A link is a row of one device's neighbour table: how well *it* hears the other, 0 to 255. Two routers may each report the pair; both numbers are kept (`at_a`, `at_b`) and the **weaker** is shown. 40 or less is weak, over 100 good. A battery device talks only through its parent. The way between routers is the devices' own when the map has it (`told`), else the cheapest over the links. `weak: own` is a device whose own link is weak, `further` one with a weak link later on its way. `cuts` lists routers others hang on: routers cut off, and battery devices that must find another.

**Places** go by address: the entity whose unique id has the device's IEEE address (from `--snapshot`, a saved answer of `/api/ha/snapshot`; ZHA's file has the entities itself), then the thing in the house bound to one of that device's entities. Everything else is under `unplaced`, with offers (the same name, the coordinator) that are never taken by themselves; `--place 0x…=id` says it. The age is when a device in the map was last heard, else the file's date, else when it came in; over 30 days is old.

Kept in `<house>.mesh.json` (a project folder: `private/mesh.json`), readable by you only: it has device addresses and names. Never in the house file, twin.json, a published or shared page or Home Assistant; an archive has it only with `--for myself`. **Editor**: **Studies ▸ Zigbee links, as reported** (import, table, lines on the plan) and the layer **Zigbee links** in Live. Pure logic: `src/core/mesh.ts`.

## Slope and rain runoff: `runoff` (F6, #251, #382)
`hs runoff house.yaml [--step 0.5] [--json]` samples the solved ground over the plot and reports max/mean slope (% and degrees), basins and which outer doors are at risk.
- Water goes round, not through: buildings (outer walls and rooms of the floors on the ground; not on piers or raised foundations), garden walls with a height, and board, panel or glass fences, open at their gates. Picket, mesh and bar fences, hedges and kerbs let it through. It leaves at the plot's edge.
- Basins: neighbouring wet cells merged, with `area` (m²), `depth` (m) and `volume` (m³, approximate); under 2 cm or 1 m² is left out. `enclosed: true` (walled in, no way out) has `depth` and `volume` null.
- Doors: outer-wall doors on floors no more than 0.5 m above the ground outside them (so an upper entrance on a slope counts). Outward is the side without a room; an angled wall's normal is square to it. At risk: in a basin, or the ground rises from the door by at least 1% and at least 5 m² drains within 1 m.
- `--json` adds the basins, doors, `maxAccumulationArea` and the `assumptions` list (no per-cell grids).

In the editor: Site plan, view layers menu, Terrain, "Rain runoff" (only with terrain; off by default, kept in the browser, not in the file or drawing exports): downhill arrows, thick lines where much water runs, hatched basins B1.., triangles at doors at risk D1.., and a card. Code: `src/geom/runoff.ts` (`runoff`, `exteriorDoors`), `src/geom/runoff-barriers.ts` (`runoffBarriers`, `houseRunoff`), `src/app/runoff-overlay.ts`, `src/cli/runoff.ts`.
Not yet: gutters, downpipes, drains, soil infiltration, rainfall intensity; ramps, decks and outdoor things as barriers; door thresholds (step height) are not read.

## Spatial HA troubleshooting (`troubleshoot`, H8 #267 / #395)
`hs troubleshoot house.yaml (--snapshot snap.json | --live) [--history h.json] [--now ISO] [--stale-hours H] [--json]` reads an HA snapshot file (K1 `home-studio/ha-snapshot`, or the flat fixture format with inline `state`, `last_changed/last_updated/last_reported`, `attributes`, device `integration`/`config_entry`/`via_device_id`) and lists problem devices: unavailable, stale (default 6 h), or battery <= 10 %.
Each has a place (floor, room, position from the house's entity bindings; else the HA area), OBSERVATIONS (unavailable since, stale for, battery, rssi/linkquality) and, separately, LIKELY CAUSES with evidence and confidence: integration outage, hub/router down, battery, weak signal, single stale sensor. A shared outage is one incident, not N problems. Also "3 of 4 devices in Garage unavailable" per room and floor.
- `--history f.json` ({history: {entity: [{state, at}]}}: GET /api/ha/history or investigate's file): "unavailable since" is the last transition into unavailable (`sinceSource: history`; `sinceAtLeast` when the run reaches the first point), not last_changed.
- `--live` reads the snapshot, plus the last 24 h of history of the unavailable entities, from the configured HA (HA_URL/HA_TOKEN, else the editor settings) through the K1 snapshot source, read-only; token never printed. Exclusive with --snapshot/--history. Tests inject the config (`runTroubleshoot(argv, {live: {config: {dir, env}}})`) and use the fake HA.
- Mesh topology: a device's parent router is read from `parent`/`parent_ieee`/`router` or the best-lqi entry of `routes`/`neighbors` in the device's or its entities' attributes (reference = device id, entity id, ieee, or name). That beats `via_device` (the coordinator); devices behind a down router are one `router:<id>` incident (cause "hub/router down").
- `health --snapshot` adds a `troubleshoot` source: one `ha-incident` issue per incident, `ha-device-problem` for a problem device no incident explains; entities already `ha-unknown-entity` are not repeated.
- Viewer and card: the `problems` layer (off by default) marks the same findings in 3D and groups shared incidents ([viewer-contract.md](viewer-contract.md), 1.13).
Code: `src/core/troubleshoot.ts`, `src/cli/troubleshoot.ts`, `src/cli/troubleshoot-live.ts`.

## The property line

`parcel.set {outline, setback?, count_eaves?}`, `parcel.corner.add {side, at}`, `parcel.corner.set {corner, at}`, `parcel.corner.delete {corner}`, `parcel.side.set {side, length?, setback?}` and `parcel.delete` edit `site.parcel` (the editor's Property line tool runs the same). Corners and sides count from 0; side i runs from corner i to i+1. `length` moves the end corner along the side. Never invent a setback: ask what the local rules say. Confirmed corners, lengths or setbacks are refused without `{"op":"unlock","quantities":["parcel:position"]}` (or `:length`, `:setback`), only on the owner's say-so. Check with `query <house> setbacks`; do not send the outline or its coordinates anywhere outside the house file.

## Limits on what may be built (`site.limits`)

`limit.set {name, buildings, options?, height_max?, height_from?, distance_min?, to?}` and `limit.delete {name}`
(format.md, Limits). Write only numbers the owner gives; never a rule from memory. `check` and `health` say which
rule is not met, by how much and from what ground level. A rule that "cannot be checked" needs what the message
names (a roof, walls), not a guess. A renamed building follows in the limits; a copy (`building.copy`) is not
added, so add it to `buildings` if the rule covers it.

`alt compare house.yaml --building "Cottage 1" a [b] [--json]` compares only that building (`house`: the main
house): its floors and rooms, gross area, footprint, ground level, ridge and eaves height, the distance to every
other building and to each side of the property line, and each limit on it, for the house now and for each
alternative.

## Survey registration and parcel import (F10, #255, first slice)
`hs register house.yaml --control "x,y=E,N" --control ... [--units m|mm|cm|ft] [--rigid] [--datum H] [--points file] [--write]` fits project-local from survey coordinates (e.g. SWEREF 99 TM) by least squares (rotation, translation, scale; `--rigid` fixes scale 1) and prints transform, per-point residuals and RMS. Heights: `"x,y,z=E,N,h"` fits the vertical datum (project z = survey height - datum), or give `--datum`. `--points` previews a CSV/GeoJSON: detected units (hint, else span over 2000 means mm; feet need `--units ft`), raw and transformed bounds, warnings (large residual, only 2 controls, bounds far from the plot). Dry run unless `--write`, which stores `site.registration: {units, rigid?, datum, controls: [{name?, local, survey, local_z?, survey_z?}]}` (inputs only; the transform is refitted on load).
`hs import-parcel house.yaml outline.csv|.geojson [--default-setback M] [--write]` converts a world-coordinate polygon through the stored (or given `--control`) registration into `site.parcel.outline`. CSV or text (#708): a header naming north and east (`N,E`, `Northing;Easting`, `Nord;Öst`, `Y,X` and the reverse) orders the columns; without one, Swedish coordinate ranges do, else x then y; point numbers, names and heights are passed over; thousands spaces and decimal commas are read. A warning says which columns were taken when they are not the first two. Reimport rule: only the outline is replaced; `setbacks` (default and per-edge overrides) are kept, overrides for edges that no longer exist are dropped with a warning, and a changed corner count warns. Code: `src/io/registration.ts` (pure), `src/cli/register.ts`. Control points can come from a file: `--controls file.csv` (`name,x,y,east,north[,z,h]`, header optional, `,` `;` or tab, decimal comma with `;`/tab; errors name the line). Reimport also keeps hand-moved corners: `site.parcel.imported` stores the last imported outline, corners that differ from it are kept and reported (`keptCorners`), `--replace` overwrites all; without a stored copy or with a changed corner count the outline is replaced with a warning. `hs terrain import ... --dry` (alias `--preview`, the default) prints counts, extent and the stored registration's RMS/residuals. `register --crs EPSG:3011` stores the points' coordinate system (alone it is added to stored points; new `--control` points without it are stored without one), and `import-parcel` then converts a file in another system: GeoJSON names its own, else `--crs EPSG:3006` (#674, `src/io/crs.ts`). Without a stored `crs` nothing is converted. The property line, the ground heights and the control points can be entered in the editor ("Bring in from a file…" and "Survey points…" in House settings, #655; new points from the editor are `rigid`).
`hs terrain import house.yaml heights.asc|.tif|.geojson [--units U] [--interval M] [--datum H] [--replace] [--write]` places ground heights through the stored registration (#385; `--origin E,N` still places them by hand). `--datum` is the height above the sea of the **garden's level** (`site.grade`), `--zero` that of the **house's zero** (z = 0; garden = zero + grade, both must agree); one is needed only when neither the registration (`datum` or points with heights) nor `site.datum` says it: ask the owner, never guess it. A height given is kept in `site.datum` (the survey points' wins). **In a batch that may be replayed, do not carry the contours**: put the file beside the house and use `{"op":"terrain.import","file":"heights.tif","datum":24.6,"replace":true}` (there `datum` is the house's zero; `garden_height` is what `--datum` means; `by: "geo"` or `origin: [E,N]` place it without survey points). `geo fetch-heights` prints this command as `operation`. Read the change's `said` in the dry run. Not in `propose` or alternatives. Read `summary.groundAtHouse` (metres from the house's zero, beside `grade`), `covered` and `warnings` in the dry run before `--write`: a wrong datum or unit shows there. Hand-made corners, points, lines, pads and sculpting stay (`summary.kept`); `--replace` takes only `source: import`. `--crs EPSG:n` names the file's coordinate system when it does not (a GeoTIFF does); it is converted when the survey points have a `crs` (`register --crs`), else both must be in the same one. `converted` in the output says what was done, and a file far from the plot says which system would fit: check that with the owner, do not guess.

## Suggested retaining walls: `suggest-walls` (F7, #252, first slice)
`bun src/cli/main.ts suggest-walls <house.yaml> [--max-slope PCT] [--band M] [--offset M] [--accept ID[,ID]|all] [--dry-run] [--json]` samples the solved ground outward from the edges of flat pads (`site.terrain.lines` with `flat`) and of graded paths/driveways (those with `profile`), and where the ground within `--band` m (default 2) is steeper than `--max-slope` % (default 50 = 1:2) suggests a #160 retaining wall along the run, `--offset` m outside the edge (default the grid step). Each suggestion has an id (stable: source and where along its edge the run starts), the path (the pad/path on its left), `retain {upper, lower}` (pad side, ground beyond), the height profile (start/end/max/mean), length, steepest slope, a reason, and a check at both ends: `meets-ground` (step at most 0.15 m), `open` (a step remains; the ground eases out over 1 m past the wall), or `joins-previous/next` (another suggestion continues it). Where the heights change along a run the wall gets `retain.stations` (`at` metres along it, linear between). Raised deck/terrace outlines and ramp edges standing more than `minDrop` (0.5 m) above the ground are sources too (kinds `deck`, `ramp`).
Default is a preview: nothing is written. `--accept id[,id]` or `--accept all` inserts those as `feature.add` retaining walls in one edit batch (all or nothing, stale-file checked, undoable like any edit); `--accept ... --dry-run` shows what would go in. Suggestions not accepted are simply not inserted. A stretch that already has a retaining wall beside it is not suggested again. With one id, `--path "x,y x,y"` (new centre line, heights read again), `--top M` (wall top above grade; the parapet is the rest) and `--thickness M` edit it before inserting (`editSuggestion`). The ground beyond an edge is read up to the next contour line, pad outline, spot height or existing wall, not past it. A suggestion outside `site.parcel`, across the house footprint, or that would move the ground by more than 0.6 m (`GROUND_MOVES`) farther than `--band` from it, alone or with the other suggestions (#638), has `rejected` reasons and is not inserted (`--accept all` skips it, naming why). Pure core: `src/geom/retaining-suggest.ts` (`suggestWalls`, `suggestInSteps` for a page, `editSuggestion`, `crossCheck`, `suggestionCommand`); CLI `src/cli/suggest-walls.ts`.
In the editor (#383): House settings ▸ Ground and foundation, "Suggest retaining walls" (also in Fences & hedges with Garden wall, and in Ctrl/⌘+K). The review lists and draws the same suggestions with why, length and height; keep or leave out each, change height, thickness and corners, then add the kept ones in one undo step. Left-out ones are not remembered. Add checks the exact kept set once together (`checkSet`, as `--accept` does): if a wall in it would move the ground too far, nothing is added and that wall says why. Code: `src/app/tool-retaining.ts` (page), `src/app/retain-logic.ts` (choices and words over the core).
These are sketches from the shape of the ground, not engineering: high walls need a professional's calculation.
## Foundation strategies on sloping plots (`foundation`, F3 #248, first slice)
House-level `foundation:`, and each detached building's own on its `buildings:` entry (#640) (optional; absent = today's behaviour, the floors stay at their `z`): `type: slab | stepped | walkout | piers | raised`, `level` (lowest house floor, absolute m; default its `z`), stepped: `axis: x|y` and `steps: [{at, level}]` (from `at` on the floor is `level` m from the base level), piers/raised: `spacing` (default 2.4 / 3 m), `crawl` (least clear height under the floor, default 0.4), walkout: `sill` (floor above the lowest ground under the footprint, default 0.15; `level` overrides), `slab` (slab thickness, default 0.15) and `wall` (perimeter wall thickness, default 0.3). Edit it with `foundation.set` (keys as above, null removes one; `building: <name>` for a detached building's, left out or `house` for the house's; `level`, `axis` and `steps.at` then follow the building, docs/format.md). The footprint is the real outer-wall outline (an L stays an L), and the report lists concrete m³: slab area × thickness plus the perimeter wall above ground (length × mean height × thickness); stepped adds the riser between two slab levels (the step height × wall thickness × the footprint's width there). A `foundation:` block also draws a Foundation mesh in 3D (#639): the slab at the analysed level (each step its own part, with the riser), the perimeter wall from the ground up to the level, a walk-out's retaining wall from the level up to the ground, and for piers and raised the counted pier grid as 25 cm square posts from the ground to the floor's underside. Floors are never moved: a level other than the floor's `z` shows as a gap (or pokes into the rooms above it). On piers no plinth is drawn and the ground runs on under the house (when it is wholly below the floor); a raised floor keeps its perimeter wall. Drawn concrete is the figures' less 4 cm of floor finish off the top of the free-standing wall; pier posts are not in the concrete figure. Plan views and drawings are unchanged. Not yet: walk-out light wells (the format has none) and retaining walls beyond the walk-out's own.
`bun src/cli/main.ts foundation <house.yaml> [--building NAME] [--compare slab,piers,...] [--json]` (`--building`: one detached building instead, with its own foundation, else a slab; without it, each building that has its own follows the house, with `concreteTotal` and `buildings` in `--json`) analyses the strategy (or each one in `--compare`, side by side, using the file's other parameters) against the solved ground under the lowest house floor's outer-wall box: exposed height round the perimeter (negative = ground above the floor) with buried/exposed length, cut and fill m³ against the bearing surface (floor for slab/stepped/walkout, bottom of the crawl for piers/raised), "holes" (area and depth of ground above that surface = needs excavation), each exterior door's threshold (level / step / stairs / buried, risers at 0.18 m, 1:12 ramp length) and pier count and heights (short ones flagged). Read-only; removing `foundation:` restores the file byte for byte.
Assumptions: floor top = bearing surface (no slab thickness), upper floors follow the base floor's shift. A door or window under the ground with a `window_well` (#890) counts as open to the well's floor. Not yet: separate retaining walls. In the editor House settings ▸ Ground and foundation sets the same keys and shows the figures, for the house or for the detached building chosen there (`--compare` without `--building` compares the house only). Code: `src/geom/foundation.ts`, `src/cli/foundation.ts`.

## Personal inventory and object records (`records`, H4 #263, first slice)
`hs records house.yaml list|show <id>|set <id> key=value...|orphans [--json]` keeps what you know about a thing you own: model, maker, serial, exact `size` (WxDxH m), `purchase.{date,shop,price,currency}`, `warranty_until`, `manuals` (paths/urls), `spares`, `service` (`service+="2026-03-01: new filter"`), `ha.entity_id`/`ha.device_id`, `notes`.
Records live in a sidecar `<house>.records.yaml` (`house.yaml` -> `house.records.yaml`) as `records: {<instance id>: {...}}`, keyed by the instance's stable id (explicit `id:` or the derived uid, see `inspect`). The house file never holds them, and no build, GLB, twin, viewer bundle or snapshot reads the sidecar. `set` refuses an id that is not an instance (`--force` overrides); `orphans` lists records whose instance was deleted (exit 3 if any). YAML comments in the sidecar are kept.
The editor shows and edits the same file (#461, the inspector's Inventory section) on this computer's development server or in an opened folder.
Privacy is per field (#391): `model maker size manuals installed` are public by kind; serial, purchase/price, receipts, notes, warranty, service, spares and `ha` are private by kind. `private.serial=false` / `private.model=true` (stored as `field_private`) override one field, `private: true` hides the whole record. The viewer draft (`publish`: `record` extra in house.glb nodes, `records` in twin.json) and the handbook carry only the released fields plus name and category; `handbook --include-private` (owner copy) adds everything. `hs inventory due house.yaml [--within 90d]` lists warranties ending (`warranty_until`) and services due (`service_every=12m` after the last `service`, else purchase/installed date), overdue first.
**Version control:** the sidecar may hold private data (serials, prices, receipts). In a project folder it is `private/records.yaml`, and the `.gitignore` that `project new`/`migrate` write keeps `private/` out of git; beside a loose house add `*.records.yaml` to your `.gitignore` yourself. `pack` leaves it out unless `--private`.
Not yet: editor panel, bulk import from receipts, HA mapping validation against a snapshot.

## Guided measurement sessions (`measure`, H3 #262, first slice)
`hs measure house.yaml start|next|record <target> <value>[mm|cm|m|ft|in] [--span KEY] [--photo FILE] [--source manual|laser|photo] [--note T]|fill <file|-> [--from <target>] [--dry-run] [--skip-unread] [--source laser|manual]|skip <target>|photos <target>|merge <other.measure.yaml>|status [--json]|apply [--dry-run] [--force] [--anyway]`. `start` first gives every wall and opening without an id a stable id (one write, one undo step; `--no-stamp` skips), so targets are ids and survive walls inserted or removed later. A session lives in the sidecar `<house>.measure.yaml` (the house file never holds it): an append-only log, one `- {json}` line per target, measurement (value in metres, original input and unit, source, optional photo, `taken_at`, note), skip or applied mark. Every append rewrites the file via temp file + rename, and loading ignores a line cut off by a crash, so a session resumes offline from the file (`start` again adds only new targets).
Targets: wall length, opening width/sill/height, room width (shorter side; applied to one-rectangle rooms only), floor ceiling height. Name a target by stable id, `floor.walls[i]` / `floor.walls[i].openings[j]`, room key or floor id; add `:<what>` when it has several (`win1:opening.sill`). The format has no estimated/uncertain marker, so a target is unresolved until it has a measurement. `next` and `status` rank by how many derived quantities one reading settles (heuristic documented at `buildTargets` in `src/core/measure.ts`: joined wall ends, openings placed from the wall start, rooms bounded, +2 for closing a loop; opening sill/height count the openings sharing the default; a value already explicit in the file scores one less), each with a reason.
What a length means (#614): the house file keeps centre lines, a tape or laser gives the distance between faces. So a wall's length is asked for along one side, between the faces of the walls that meet it there (or, outside, from outer corner to outer corner), and a room's width between the faces of its walls; `next`, `status` and the editor name the side and the faces and give the model's value of that same distance, from the real thickness of each wall. A wall with different clear lengths on its two sides has a distance for each: `--span left|right|centre` (seen from the wall's `from`), a menu in the editor. Where no distance between faces is well defined (a curved wall, a wall met at an angle, one that runs on past the joint, or one with another wall in the way on both sides) the centre line is used and the reason given; a room that is not one rectangle, or has a side with no wall, uses its drawn outline. An opening is the hole in the wall, frame included; a door width is the leaf. Each new log entry keeps its distance as `span`. An entry without `span` is older and keeps its old meaning, the centre line; the CLI and the editor say when there are such entries, since a value read between faces should then be measured again.
Which wall a reading is on (#616): a target with an id is named by it. One without (the editor and `--no-stamp` give none) is named by its number, so its entries also keep a `place`: a wall's two ends, an opening's wall, kind and offset, a room's key, id and outline, some of a floor's walls. When others are added or removed the reading follows its wall. When the wall has been moved, changed or removed, or two are alike, the reading is held back with the reason and never applied or marked; measure again, or take it back. `apply` logs where it put things (`moved`), so applying twice, undo and redo keep every reading. Older entries without a place go by the number as before, and that is said. A room key used on several floors is written `floor/key`.
Several readings (#588): `fill` reads a laser meter app's export, spreadsheet columns or typed lines (`-`: standard input) and puts the values into the open targets in `status` order (`--from`: start there); a line named exactly like a target (`south`, `win1:opening.sill`) goes to that one. Values may carry m, cm, mm, ft, in or fractions, decimal comma or point; a bare number is in `--display-units` (metres) and said so. What can be read two ways ("150" in metres, "3 420", "1.234,5") or not at all is listed and keeps its place, and then nothing is stored unless `--skip-unread`. Lines with no number (headings) are listed and left out. Values far from the model are stored and marked `conflict`. Source `laser` by default; the house changes only on `apply`. Parser: `src/core/readings.ts`.
The editor has the same session (House tab ▸ Measuring session…): value and Enter stores and moves to the next target (a meter that types as a keyboard works as it is), several pasted values are previewed against the targets (start earlier/later, skip, swap, remove, edit) before they are kept, readings can be taken back (a `drop` log entry), and Apply is one undo step. The log is the same sidecar file through the dev server (this computer only) or an opened folder; elsewhere (a phone, a single file) it is kept in the browser and can be copied out for `merge`.
`record` compares with the model: `confirms` (within 1 cm), `update`, or `conflict` (off by more than max(0.5 m, 25 %): probably the wrong target or a typo). Repeat readings that disagree by over 2 cm are noted; the latest wins. `apply` prints the edit ops (same JSON as `edit`) and, without `--dry-run`, writes them; conflicts are held back unless `--force`. Exit 3 when every reading is held back.
How lengths are applied (#613): the wall across the end moves whole along the measured direction (`wall.move`, or `group.move` for walls in one line), so walls stay straight and rooms, openings and joined walls follow; only a free end is moved by itself (`wall.move-end`). All measured and confirmed lengths of a floor are solved together. Readings that cannot all be true (opposite sides of a rectangle more than 1 cm apart) are all held back and name each other; nothing is averaged. A confirmed length, position or thickness never changes: a reading against it is held back and says which. When a wall would still turn or miss its length (several slanted walls at one joint, more lengths than the outline can take) the editor warns before applying and the CLI writes nothing without `--anyway`.
Marks: an applied manual or laser reading is marked `confirmed`. A wall length taken between faces is marked only when the thickness of the walls at its ends is confirmed, since the stored centre line rests on it; until then the length is applied and the walls to confirm are named (confirm them, then `apply` again).
Photos: `record --photo FILE` copies the image to `<house>.measure/photos/<sha256>.<ext>` (private like #263 records: nothing reads it for builds or exports) and logs that name; `photos <target>` lists them. `pack` leaves the `*.measure/` folder out unless `--private`. A photo-only reading changes no mark.

Merge: `merge <other.measure.yaml>` unions another device's log into this one (and copies its photos from `<other>.measure/photos`): identical entries once, entries ordered by time (so the same result either way round, and a second merge changes nothing); two readings of one target that differ by more than 2 cm are both kept and printed as `DISAGREE` (`status` notes them too and `apply` uses the latest).

Laser: `MeasureDevice {connect(), read()}` in `src/core/measure.ts` with `MockLaser` for tests; no Bluetooth code yet: `src/io/laser-ble.ts` is a documented skeleton (`BleLaser` over a `BleLink` and a per-model `LaserProfile`, explaining what a Web Bluetooth adapter does in the browser); it is not wired to anything and has no native dependency. Remaining scope of #390: real BLE adapter and vendor table. Code: `src/core/measure.ts`, `src/core/measure-session.ts`, `src/core/measure-spans.ts` (what is measured), `src/core/measure-solve.ts` (which walls move), `src/cli/measure.ts`.
Not yet: photo storage/attachment into `pack` and viewing/annotating photos at the element, a real BLE laser adapter, room-width and ceiling ops beyond the floor height, measuring from a dimension shown in the editor, stamping stable ids on start, session merge across devices.
## Renovation feasibility (`feasible`/`feasibility`, H7 #266, #394)
`hs feasible house.yaml island --room <key|floor/key|name> --size 2.0x0.9 [--clearance 1.1] [--end-clearance M] [--grid 0.05] [--limit 5] [--json]` searches the room's free floor (room less walls, floor-standing furniture, door swing/passage zones, open passages) for positions and both orientations of a W x D island that keep `--clearance` m (default 1.1) along its long sides and `--end-clearance` m (default: the same as `--clearance`, all round; e.g. 0.9 for a narrower walking passage) past its ends. Feasible: placements ranked by margin (extra clearance still left), nearest obstacle ids with measured gaps, a proposed `item.add`. Infeasible: free width/depth against the need per orientation (which axis, how many metres short, the walls/items bounding it), the best clearance an island of that size would still get and what limits it.
`hs feasible house.yaml widen-door <opening id|floor.walls[i].openings[j]> --width 1.0 [--jamb 0.1] [--json]` checks the host wall (ends, corners, T-junction stems, crossings, neighbouring openings, `--jamb` m of wall left at each side) for the wider opening. Feasible: the least shift (keeps the centre when it can), proposed `opening.set` + `opening.move` ops (staged against the file to check they apply: `verified`), quantities: wall length/area/volume to remove, old opening to infill, lintel span and length (0.2 m bearing assumed). Infeasible: the widest that fits and the limiting elements with ids and distances.
Read-only (but for `layouts --pick N --write|--keep`): ops are proposed, never applied, so they can be staged with `do`/`edit` or become an alternative later. Exit 0 feasible, 6 infeasible, 2 bad input, 4 not found, 5 ambiguous. Code: `src/core/feasibility.ts` (pure), `src/cli/feasible.ts`.
`widen-door` also re-checks the wider leaf (staged ops): its swing and passage against furniture, its swing against other walls and other doors' swings; `swing.conflicts` lists only what the new width adds.
`hs feasibility house.yaml --compare A,B [--costs costs.yaml] [--island room:2.0x0.9] [--pull-out 0.75] [--json]` (#394) runs every layout check on the house as it stands and on each alternative (merged onto it as `alt compare` does): door swings/passages blocked; chairs and stools at a table, desk, island or counter without `--pull-out` m behind them; fridge (its width), dishwasher, oven, washer and dryer doors (0.6 m) without opening room in front; tall furniture over 25% of a window's width within 0.3 m; habitable rooms with no window (bathrooms, halls, storage ... excluded by name); clearance violations. Columns: pass/FAIL per check, area, rooms, cost (`--costs`), walls demolished/new and openings changed (renovation #231), furniture moved, timeline phase (#328). Facts only: which checks fail, problems an alternative adds or clears, furniture it moves, a room whose only window it removes. Exit 0 when some alternative passes everything, else 6. Code: `src/core/feasibility-checks.ts`, `src/core/feasibility-compare.ts`.
In the editor (#462, `src/app/fits.ts`): a room's "Fit an island…", a door's "Make it wider…", and a table beside each alternative in "Renovation and timeline…".
`hs feasible house.yaml layouts --room <key|floor/key|name> [--alternative NAME] [--limit 3] [--json]` (#394) suggests up to three ways to stand the furniture the room already has. Only `move` and `turn` ops: nothing is added, resized or deleted, and the same house gives the same answer. A table goes with its chairs, a bed with its bedside tables, a sofa with its coffee table and rug, and everything with what stands on it; a group that finds no place whole is tried piece by piece. These stay, each with its reason in `stays`: built-in things (kitchen, island, closet, fridge, oven, fireplace, radiator), plumbing, what hangs on a wall, lamps and devices, a confirmed position or turn, a thing in a `gap` rule, a rug nothing stands on. Every suggestion is staged and must pass the checks of `--compare` plus overlaps, walls and rooms, for everything that may be moved; what is wrong among things that stay is listed in `remaining`. A thing that finds no place is in `left` ("LEFT OVER") and stays where it stands in the file, so say so to the owner: that layout passes only without it. Ranked by how much is used, then by how little moves; `reason` and `notes` say what is less good (a sofa that no longer faces the TV, a piece out from its wall, little room in front, less than 0.6 m to walk between the doors). Exit 6 with `why` when there is none: `nothing-to-move`, `no-room`, `no-other`.
`--pick N` prints suggestion N's ops and writes nothing; `--pick N --write [--expect REV]` writes it through the same path as `edit` (rules, confirmed marks, revision check: exit 3 when stale); `--pick N --keep NAME` keeps it as a design alternative. With `--alternative NAME` it works on that alternative and can only be kept as a new one. It checks measurements, not load-bearing walls or building rules. Code: `src/core/layout-suggest.ts` (pure).
New furniture for a room instead of moving what it has: `hs style furnish house.yaml <style> --room KEY [--replace] [--json]` (#977, docs/home-styles.md).

In the editor: a room's **Suggest layouts…** (`src/app/fits-layouts.ts`) draws one at a time on the plan (old places dashed, new ones blue, left over red); ‹ › or the arrow keys step, **Use this layout** is one undo step, **Keep as an alternative…** leaves the house as it is, Escape leaves nothing behind.
Not yet: load-bearing/structure checks, multi-room quantities.
## Design alternatives and comparison (`alt`, H1 #260, first slice)
`hs alt create house.yaml <name> [--from REV] [--ops ops.json|-] [--text changed.yaml]` stores a named alternative (a free name such as "Big one" becomes the title, the file is `big-one`) in the sidecar `house.alts/<name>.yaml` (never in the house file): the base revision hash and text plus edit-style JSON ops (replayed on the base) or a whole changed house file. `--from` must be the current revision, or `--from git:<rev>` to branch from the house as committed at that git revision (read with `git show`; a plain old `--from <hash>` is refused: stored revisions keep summaries only; an old file without ids merges by position, so it may report conflicts). `create` stamps stable ids (`id:`) on walls, openings, rooms without a key and floor items that lack one, in the house file and in the alternative, so later merges after deletes/inserts match by id. `alt list` shows each one and whether its base has since changed.
`alt compare house.yaml <a> [<b>] [--costs costs.yaml] [--json]` lines up base (the house now) with the alternatives: area per floor and per room, room count, wall length and wall area, door/window/open counts, clearance violations, storage volume (closets, cabinets, shelves ... or `storage: true` with a `size`), quantities by furniture type, and with a `costs` file (`floor_m2`, `wall_m`, `wall_m2`, `opening`, `finishes: {material: per m2}`, `currency`) a cost; finish areas come from room `floor` materials and wall `finish` faces and bands (`finishes` in the JSON metrics). Storage volume uses an item's `size`, else the library/catalogue size of its type. JSON has values and deltas against base.
`alt apply-preview house.yaml <a>` and `alt adopt house.yaml <a>`: adopt writes only when the base is unchanged, or when edits since touch other elements (merged per wall, opening, room, item, floor keys and top-level keys, by `id:`/room `key`, else by position, keeping YAML comments). A conflict (the same element changed on both sides) lists both and writes nothing (exit 3). `alt adopt house.yaml <a> --only id,id` takes only those elements (wall/opening/room/item ids, or full keys as `apply-preview` lists them) plus what they depend on (an opening's new wall, a new floor) and keeps the rest as the alternative, rebased on the house as it is now (`partial` in its file). The certainty guard (#362) runs across adopt: an alternative that changes a confirmed quantity is refused with the standard message unless `--unlock <id>:<quantity>,...` (`--reconfirm` keeps the mark); `apply-preview` shows the refusal. On a write the previous house is kept as the alternative `original-<date>`, which can itself be adopted to go back.

`alt rename house.yaml <a> <new title>` gives an alternative another title (its file keeps its name); `alt duplicate house.yaml <a> <new title>` copies it, base and changes, under a new name, for a variant (#842). People call alternatives of colours, materials and furniture *styles*; the editor makes and edits them in place (House tab ▸ Alternatives and designs).
**A look only (#855).** For a style, use `alt create house.yaml <name> --look [--ops ops.json|- | --text changed.yaml]`: it stores only the colours, materials and furniture pieces that differ, by stable id (`look:`, docs/format.md), and is put on the house as it is at any time, so it never conflicts with moved walls or ground. Ops that move, measure or build something, or touch a Home Assistant link, are refused with a list (exit 2). `alt edit house.yaml <name> --ops ops.json|- | --text changed.yaml` changes an alternative of any kind (whole house, one building, look) and never the house: ops run on it as `alt show house.yaml <name>` prints it. `alt show` takes one alternative of any kind, or several designs. `alt list --json` has `kind`: `house`, `building` or `look`. `show`, `edit`, `apply-preview`, `adopt` and `compare` print `NOT APPLIED <id>: why` for what of a look has nothing to go on (`left` in `--json`, in `notes` for `compare`); tell the owner. Code: `src/core/look.ts`, and `openToEdit`, `editCheck`, `keepEdited` in `src/core/adopt.ts`.
In the editor (#388): House tab ▸ **Alternatives and designs** (or the command search) lists the same files and makes, shows, compares, chooses and deletes them. One made there is a whole copy of the open house, unsaved edits included: `copy: true`, `base.text` is that house, no ops, and `title` is what the person called it (`name` stays a plain file name). Taking a copy gives exactly that house back, later edits included, so it never conflicts (`takeOnto`); `alt adopt` does the same. A shown alternative is only drawn (`Editor.showAlternative`): `ed.doc` and `ed.house` stay the house, so save, drafts, exports and publish never see it, and the house is read only until **Back to the house**. New code that draws what is on screen reads `ed.drawnHouse`; code that writes, sends or prints reads `ed.doc`. Choosing is one undo step in the open house, writes `original-<date>` first, and the file gets `adopted` once the house is saved. The dev server has it for examples (`POST /api/alternatives`, `POST …/<name>/adopt`, `DELETE …/<name>`; it never writes a house file). Without a house folder the section says why.
**Designs of one building (#607).** `alt create house.yaml <name> --building "Cottage 1"` makes a design: an alternative with `building:` that may change only that detached building, that is its floors, the roofs on them, its `buildings:` entry (it may move and turn) and definitions it adds (materials, components, door styles, models; never changes to existing ones). Anything else is refused with a list of it. Without more it starts as the building is now; `--template cottage --width 6` puts a template's building where it stands, `--box 6x4.5 [--height 2.4] [--roof gable --pitch 27]` an empty box of that outer size, without a roof unless `--roof gable|hip|shed|flat` is given; `--ops` and `--text` work as for other alternatives. Both `--template` and `--box` drop the building's HA entities from the design. Ids, room keys and roof names a design adds get the building's name in front (`cottage-1-bench`). `alt list --building B` lists them; "(base changed)" there means that building changed since, not another. `alt compare` counts plot sides from 1, as the editor does ("plot side 1 (south)"); setback keys and `--json` figures count from 0.
`alt show house.yaml <a> <b>` writes the present house with those designs on it (one per building) to stdout; `--preview out.png [--floor ID]` draws a plan of it (the site plan by default), `--json` adds what was applied. It never writes the house. A design that conflicts with edits since it was made, or whose new id is already used, is left out and named on stderr (exit 3); main house edits never conflict. `alt adopt house.yaml <name> [--expect REV]` takes one design (no `--only`) and keeps the building as it was as `<building>-before-<date>`, itself a design: adopt it to go back (exactly the old file when nothing changed in between). The confirmed-measurement guard applies as for any alternative, and `--unlock` names what may change.
Code: `src/core/designs.ts` (`composeDesigns`, `mergeDesign`, `designOf`, `outsideShown`, `outsideBuilding`), `src/core/design-new.ts`.
Adopting any alternative that takes away walls, rooms or items with confirmed measurements is allowed and said: `apply-preview` and `adopt` print "Removes N confirmed measurements: ... They stay in <name>", and `--json` has `removed` (`ids`, `count`, `kept_in`, `message`). Tell the owner.
**In the editor (#688):** **Designs** on a detached building (its bar in the whole plot, the House panel on the whole plot or one of its floors). Showing one draws it on the plot; edits go into the design file, the rest of the house is locked, and the house file, drafts, drawings and publish keep the present house (File > Export for other programs takes what is shown, and says so). There: new design (a copy of what is shown, a template, an empty box, or the building left out, which is one `building.delete` op with `drop_refs`), rename, duplicate, delete, compare two, choose (one undo step, the old state kept as a design), figures and limits. The house's limits are written on the whole plot beside the property line. `ed.doc` is then the composed house, marked in its text; code that writes, sends or publishes the house must use `ed.fileDoc` (`src/app/shown-mark.ts` refuses marked text). Code: `src/app/design-session.ts`, `designs-{logic,view,panel}.ts`, `limits-panel.ts`. Browser suite: `test:designs`.
Not yet: MCP exposure, stacking alternatives, ids for site features and alternatives branched from old git files that predate ids. Code: `src/core/alternatives.ts`, `src/core/adopt.ts`, `src/core/compare-alts.ts`, `src/cli/alt.ts`, `src/app/alternatives-{store,logic,panel,api}.ts`.

## Quantities and shopping list (`quantities`, #587)

`quantities house.yaml [--room R]... [--alternative A[,B]] [--shopping] [--json|--csv]` measures per room: floor area per flooring material, wall area per finish material (openings cut out; paint as litres when a `coverage` is known), ceiling area (along the slope, without stairs, voids and roof windows; by material when the room has a `ceiling`), skirting length (not across doors) and furniture/devices/lamps by type, and prices them from the optional top-level `prices:` (format.md, Prices: unit, waste per cent, pack size, paint coverage/coats). `--shopping` sums over the chosen rooms, adds waste and rounds up to whole packs. `--alternative` prices an alternative as it was made with its own `prices:`; several names (`base,a,b`) give one report each, which makes variants easy to compare. Areas and lengths follow `--display-units`; prices and pack sizes stay in the units of `prices:`. A material with no entry shows its quantity only; set prices with a plain edit of `prices:` (`edit` ops on the top-level key). `alt compare --costs` stays the quick whole-house estimate; this is the per-room takeoff.

## House handbook (`handbook`, Q7 #329)
`hs handbook <house> -o DIR [--pdf f.pdf] [--copy owner|contractor] [--sections plans,rooms,devices,maintenance,renovation,electrical,materials,costs,photos] [--address TEXT] [--lang en|sv] [--include-private] [--costs]`
writes an offline HTML folder (index.html, a page per section, `style.css`, `assets/`; relative links only, nothing
loaded from the network, opens from file://) and one PDF (pdf.ts; A4 text pages, wide tables landscape, plans as
their own pages; photos on A4 pages). Content: cover (name; address from `--address`, the house's `_address` or
project.yaml `address`, and `site.geo`, owner copy only), the drawing set's floor and site plans and the `sheets:`,
rooms with finish and every wall face's finish, paint and bands, devices and lamps per room (model and manuals from
the records sidecar, installed date from `installs`), maintenance (install history; records' service, warranty,
spares), each unadopted alternative as a renovation (totals, tables, demolition/proposed plans), circuits, points
and electrical plans, materials with paint, and pictures the house file names (`_photo: assets/...`, the underlay)
plus, owner only, records' photos. The `costs` section is `quantities` (#587) with the house file's own `prices:`:
a total as measured and in whole packs, a table per room, every line without a price and why, and for each renovation
the change at those prices and at the rates written in the alternative (`costs:`). No price is made up.

`--copy contractor` runs `redact()` (src/export/handbook.ts `CONTRACTOR_RULES`): location, people, HA entity ids,
network (IP, MAC, host), codes (code/pin/password keys), security devices (alarm, camera, lock: kept as "security
device" and its room), private/ files, free-text notes, record fields outside `exportFilter`, and the cost schedule
(`--costs` puts that one back); then `TEXT_SCRUB` replaces any entity id, IPv4 or MAC left in any text or plan SVG.
The cover lists what each rule removed.

**Private marks**: a record has `private: true` (`hs records <house> set <id> private=true`; the inventory form's "Keep
everything about this private"). What is written on a part of the house has `info.private: true` (docs/format.md, Element
information): the box under the note in the inspector, or `{"op":"note.set","id":"boiler","text":"...","private":true}`
with `hs edit`. It hides that part's note, its `note` keys and its install notes, not the part itself. Marked things are
never in a contractor copy, and in the owner copy only with `--include-private`.

**Pictures**: neither format carries a picture's position, time or camera data. The web pages hold the pictures
without metadata; the PDF holds them upright, at most 1600 px on the longer side, re-encoded as JPEG, two abreast with
captions. One that cannot be included (missing, outside the project, private, unreadable, HEIC/TIFF) is listed in the
handbook with why, and printed by the command. The command cannot put a WebP picture in a PDF (the editor can).

**Language**: `--lang en|sv` (default en). Names from the house stay as written; the words on the drawings follow.

In the editor: File > House handbook... makes the same handbook in the page from the house as it is now (unsaved
changes included), as one PDF or a zip of the HTML pages, in the editor's language; the contractor copy is preselected,
with its own box for the cost schedule. It never reads private/ files, so an owner copy with private details lists them
by name only (use the command to include them).

## A read-only 3D view to send (`share`, #631)
`hs share <house> --out DIR [--single-file] [--name TEXT]` writes the shared viewer and the model as a page with no editing, no Home Assistant and no requests: `DIR/index.html`, `house.js`, `share.js`, or with `--single-file` one `DIR/<name>-view.html` (or the file, when `--out` ends in `.html`). Both open from disk and from any web server. It has a floor picker, saved views, turning and zooming, whole walls on or off and walking; English or Swedish by the browser. It prints the size and warns above 25 MB. A folder that is not empty and not an earlier share is refused, and no file that share did not write is written over.
What goes in is an allow-list (`src/share/model.ts`): the geometry and materials' colours and patterns; the house's, floors', rooms' and saved views' names (these are shown, so check them; `--name` replaces the house's); room centres; door sizes; wall and plot rectangles and ground heights. Everything else is left behind: records, notes, Home Assistant ids, names and states, location, coordinates, address and neighbours, private/ and other private files (a model there stops the share), paths, authors, underlays, door and building names, node and custom material names, cameras, alarms and locks, electrical circuits, hidden runs and floor build-up. Daylight is a fixed summer noon.
In the editor: File > Share a view... downloads the one file, unsaved changes included. The page's code is `api/share-page` (gzip), from the local app's server or, on the published site, a file (kept for offline use).

A link: put the file on a web host that lets other sites read it, then send `<published site>/view.html#view=<the file's address>` (a folder's `index.html` or `house.js` works too). `view.html` (`src/share/view.ts`) treats the link and the file as untrusted: https only (http to localhost), no redirects, at most 60 MB and 60 s; nothing from the file is run; the data is copied field by field into a new model and `.glb` (`src/share/link.ts`) and shown by the site's own page code in a sandboxed frame that cannot reach the editor's storage. A new field in `model.ts` must be added to `link.ts` too, or `view.html` drops it (`test/share-link.test.ts` compares the examples). Tests: `test/share.test.ts`, `test/share-link.test.ts`, `test/browser/share-view.ts`, `test/browser/shared-link.ts`.

## Renovation phases: existing, demolition and proposed plans (`renovation`, B8 #231, first slice)
Phases are derived, never stored: the house file as it stands is `existing`; an alternative taken onto it (the `alt adopt` merge, in memory) is the proposed house. In the existing house but not the proposed one = `demolish`; only in the proposed one = `new`; changed = both. A wall counts as changed when its centre line, thickness, material, `outer`, `top` or angle changes (a finish, a band or an id alone is no demolition). Openings are compared per wall by position, kind, sill and head: moved or resized = removed + added; the openings of a demolished or new wall go with it. Rooms by floor and key, items (furniture, devices, lamps) by uid.
`hs renovation house.yaml --alt NAME [--json]`: walls demolished and new (count, length, gross area at floor height, by material and thickness), openings removed and added (kind, width x height, wall), rooms whose floor area changes (gone, new or resized) and totals. A conflicting alternative (`alt apply-preview`) is an error.
Sections and elevations (A8, #221): `hs section house.yaml <id> -o F.pdf [--scale 1:50] [--json]` for a cut under `sections:` (or `--from x,y --to x,y`); `hs elevation house.yaml <wall> --face inner|outer|left|right -o F.png --json` lists openings, points and things with their heights. To place by height, edit `item.set {z}` or `electrical.set {height}` and draw again. Every title block says "Check measurements on site" unless `--note` replaces it or `--no-check` is given (format.md, Sheets). `--lang en|sv` picks the language of the words on any drawing (default the house's `language`). Cuts are edited with `section.add {id?, name?, from, to, look?, depth?}`, `section.set {id, ...}` and `section.delete {id}`. `hs drawings ... --sections` adds the cuts and the facades as pages, `--elevations facades|inside|all|none|WALL[:FACE],...` other walls. A facade is the whole side of a building with its roof, levels and ground line (#874): `hs drawing house.yaml --facade north|Garage:north --out F.svg|.png|.pdf|.dxf`, or `drawings --facades`. Code: `src/export/section.ts`, `src/export/elevation.ts`, `src/export/sheet.ts`. Not yet: editor tools, stairs and gables in sections.
`hs drawing house.yaml --phase existing|demolition|proposed --alt NAME --out F.svg|.png|.pdf`: existing is the plain plan (note "Existing"); demolition is the existing plan with what goes cross-hatched in a dashed outline (removed openings a dashed crossed box, gone rooms a dashed outline), new work not shown; proposed is the proposed house with new walls hatched one way in a heavy outline and new openings in a heavy box, demolished work not shown. Red and blue, but the hatching and line style carry the meaning; a legend sits top left and the title block says which plan. `hs drawings house.yaml --pdf F.pdf --alt NAME` adds a demolition and a proposed page for each floor the alternative touches. SVG marks: `data-phase="demolish|new"` with `data-wall`, `data-opening` (`<wall src>:<index>`), `data-room-phase`, `data-item`.
The existing house's file, build, twin and HA bindings are untouched by all this until the alternative is adopted. Code: `src/core/renovation.ts` (pure: `renovation(existingText, proposedText)` -> marks and quantities), `src/cli/renovation.ts` (`phaseTexts`, `renovationFor`), `DrawingOptions.phase` in `src/export/drawing.ts`, `DrawingSetOptions.renovation`. Tests: `test/renovation.test.ts`.
Not yet: explicit `phase:` keys on elements (for a renovation drawn without an alternative), editor UI (a phase switch in the plan and drawing export: call `renovation()` with the house text and `mergeAlt(...).text`, pass `{view, marks}` as the drawing's `phase`), net wall areas, demolished furniture symbols beyond a box, costs per phase.

## Publish a matched model with rollback (`publish`, E7 #245, #378)
`hs publish house.yaml plan|apply|rollback|status --target dir:<path>|ha [--viewer house-viewer.js] [--preview plan.html] [--json]`. The draft is built in memory: `house.glb`, `twin.json`, `building.json`, referenced project files (`assets/...`) and, with `--viewer`, the viewer bundle (a matched pair: data and the viewer that reads it, one version folder).
`plan` is dry. It compares the draft with the deployed manifest: added/changed/removed files (sha256, size), missing referenced assets, entity bindings added/removed, total size and delta, and viewer compatibility (data needs viewer >= 1.0/1.2 terrain/1.3 build-up; blocked, exit 3, when the deployed viewer is older or its API differs, unless `--viewer` ships a new one). It prints a plan hash; `--preview` writes a static HTML of the plan.
`apply --approve <hash>` refuses without the exact hash of the plan the user saw (or if the draft or deployment changed since). It uploads into `<target>/.staging/<version>`, verifies every file's hash, commits to `<target>/versions/<version>/` (with `manifest.json`), then writes `<target>/active.json` {version, previous} by temp+rename. An interrupted upload leaves `active.json` untouched; the next `apply` resumes (staged files with the right hash are kept) and removes other staging. `--keep N` (default 3) prunes old versions, never the active or previous. `rollback` points `active.json` back to `previous`. Code: `src/core/publish-plan.ts`, `src/io/publish-target.ts` (`PublishTarget`, `LocalTarget`, `FakeTarget`, `interruptAfter`), `src/io/publish-flow.ts`, `src/cli/publish.ts`.
`bindings` are every entity id the built twin refers to (#378).

**`--target ha` (#378)**: the Home Assistant in the editor's settings (`~/.config/home-studio/ha.json`, or `HA_URL`/`HA_TOKEN`; `ha:<url>` only when it is that instance), through the Home Studio integration's own Publish (ha-home-studio #409), the same calls as its sidebar panel: `POST /api/home_studio/publish` (multipart `house.glb`, `twin.json`, `building.json`, `house.yaml` and, when the house opts in, `sun.json` and `derived-entities.json`; the integration names the version, stages, checks, switches `active.json`, keeps the previous and prunes), `home_studio/studio/versions`, `home_studio/studio/activate` (rollback = activate `previous`) and `home_studio/studio/draft`. The pictures, models and heights file that the house names are kept with the version (#813; `plan.houseFiles`, part of the plan's hash; at most 60 MB a file, 300 MB and 300 files in all, for administrators only), and so is who built it (`built_by`, #814). An integration older than that leaves them out (a plan warning). No `--viewer`/`--keep`: the viewer is the integration's, read from `/home_studio_card/vendor/house-viewer.js` for the compatibility check (unreadable: blocked). The deployed side is the active version's manifest plus its served `twin.json`, compared by content because the integration re-writes it. The plan adds a **live binding check** (`plan.live`, from `get_states`): bound entities Home Assistant does not have, or has as `unavailable`, are warnings before apply. When Home Assistant holds a different draft, the plan says so (the panel keeps opening that draft); when its draft is this file, apply sends its revision, so a panel save in between refuses the publish. After apply the stored files are checked against what was sent. The token is sent only to that URL and is never printed or stored. Tests: `test/publish-ha.test.ts` against the fake HA (`startFakeHa(token, { studio: true })`).
**Dashboard resource**: no step. The integration adds its card loader to every page and registers it as a Lovelace resource on storage-mode dashboards itself (#409), and serves the house at `/home_studio_house/` from the active version, so the switch of `active.json` is what dashboards show: an open card hears `home_studio/house/subscribe` and reloads the model in place within seconds, keeping its camera, floor and layers (#663; viewer 1.14 `reload()`).
**What the publish removes** (#809): the integration keeps the new version, the one shown until then and the three newest, and deletes the rest. The plan says it first: `removes version <id>, published <time>`, or `older versions: none is removed`, or why it cannot be said (`--json`: `removes: {known, keep, versions}` or `{known: false, why}`). It is part of the plan's hash: approve again when the stored versions changed. `HA_KEEP` in `src/core/publish-compare.ts` must match `KEEP` in the integration's `studio.py`; an integration that reports `keep` with its versions is believed instead.
Not yet: a card-rendered preview, editor UI (the panel's own Publish and Versions already cover the in-HA flow).
**Publish in the panel** (`src/ha/panel-page.ts`, #409): saves the draft, builds `house.glb`, `twin.json`, `building.json` and, when the house opts in, `derived-entities.json` and `sun.json` in the build worker, and posts them with `house.yaml` and the draft revision. `src/export/ha-files.ts` makes `building.json` (always) and the two sensor files for both the CLI and the panel, so the conditions are the same. The panel reads the house's own models from Home Assistant and sends those added there with Save (#813, docs/ha-connection.md). One thing the CLI reads from files next to the house the panel does not have: the public fields of the inventory records, so a CLI publish has `records` in `twin.json` (and `record` extras in `house.glb`) and a panel publish does not. Private record fields are never published by either; the panel's sun table is computed at the time of the publish. A house that stops opting in publishes a version without the file (each version has its own folder). After a publish the status line says what is missing: no location (sun sensors unavailable), `ha_entities.sun` names that match nothing, a `site.context` file the panel could not read (#761: `home-studio ha draft push` sends it), and a file Home Assistant did not store (an older integration; one that refuses the file fails the whole publish and keeps the last version). Tests: `test/ha-files.test.ts`, `test/browser/panel-publish.ts` (`bun run test:panel-publish`). **No house in Home Assistant** (#646, draft `source: 'none'`): the panel opens nothing; the editor's start card says "No editable house in Home Assistant yet" and offers Open file (import), the examples (`examples/` ships beside the editor with `examples/index.json`: ha-home-studio's `card/vendor_studio.py`, and `tools/viewer/release.ts` for `card/vendor.py`), New house and this browser's leftover drafts, each only as a choice; Publish with no house open does nothing, so a blank house is never saved or published by itself. A new house started there gets the Home Assistant draft as its file. **A refused publish** (#647): when the integration refuses a house very different from the published one (409 `{message, reason: "different_house"}`; its panel passes the reason on as the error's code and `reason`), the editor shows the message in an ask-dialog (`askCareful` in `src/app/ask-dialog.ts`) with this house's name, floors and rooms, Cancel the default and "Publish anyway" second, which sends the same files again with the form field `force=true`; an empty house (no rooms, no walls) gets no "Publish anyway" (`src/ha/panel-logic.ts`). Any other 409 (a stale revision, no reason) is the plain failure, with Reload draft. The fake HA refuses with `studio.refuse`. Tests: `test/browser/ha-no-house.ts`, `test/ha-panel-logic.test.ts`.

## Assisted reality capture (`capture`, H2 #261, first slice)
`hs capture house.yaml import <scan.json|plan.csv> [--align rotate=DEG,dx=M,dy=M | --control sx,sy=px,py --control ...] [--threshold 0.7] [--tolerance 0.05] [--floor ID] [--units m|mm|cm|ft] [--name N]`, then `capture house.yaml list`, `confirm <id> [value]`, `adopt` (`--json` everywhere).
**Room-scan JSON** (what phone room-scanning apps export, simplified): `{format: "room-scan", version: 1, units: "m", floor: "main", controls?: [{scan: [x, y], project: [x, y]}], walls: [{from: [x, y], to: [x, y], height?, thickness?, confidence}], openings: [{type: door|window|open, wall: <index in walls>, offset, width, height?, sill?, confidence}], objects: [{category: "sofa", box: {center: [x, y], size: [w, d, h?]}, rotation?: deg, confidence}]}`. Walls are 2D segments; `offset` is metres along the wall from its `from` to the opening's near edge. `confidence` is 0-1 (missing: 0.5 with a warning). **Measured-plan CSV**: `x1,y1,x2,y2[,thickness[,confidence]]` per line (confidence 1 when absent), or a header naming columns (`x1,y1,x2,y2,thickness,height,confidence`); `--units` for non-metre files. A bad file is refused with the element named (`openings[2].wall: ...`).
**Registration** (`src/io/capture-import.ts`): `--align` rotates about the scan origin then translates; `--control` (or `controls` in the file) are 2+ scan/project point pairs fitted with `io/registration.ts` (rotation + translation, no scale; a poor fit warns). Without either the scan is taken to be in project coordinates.
**Suggestions** (`src/core/capture-suggest.ts`): endpoints within 5 cm snap together and near-collinear overlapping segments (3 deg, 5 cm, gaps under 10 cm) merge into one wall, unless one goes on more than 5 cm thicker or thinner. New walls are marked outer (`src/core/outer-walls.ts`, shared with the Live Home 3D import and the traced plans): from a measured plan as for a traced one (below); from a room scan or RoomPlan, which see walls from inside only, just the walls with a window in them and those in line with them, the others being listed as `unseen`. A wall marked outer with no thickness in the file keeps the house's usual *inner* thickness, written and marked guessed, so no face moves and the room keeps its inside size; set the real one with `wall.set {thickness}` when it is known (the wall is centred on its line, so move it outwards by half of what is added). Walls the house has are never changed by this. A wall is matched to a house wall on the floor (parallel within 5 deg, within 30 cm, half overlapping): `update` (wall.move-end), `match` (nothing to do) or `new` (wall.add, id `scan-wN`). An opening lands on its wall: an opening of the same kind within 30 cm along the wall is `update`/`match` (opening.set/opening.move), else `new` (opening.add). An object maps to a library type (`sofa`, `bed`, `table`, ...; unknown categories become a `box`), matched to an existing item of that type within 0.5 m, else `item.add`. Every suggestion has `source` (file, element index) and `confidence`; every measurable value is a dimension (`c3.width`, `c1.length`, ...) that is `ok`, `tolerance` (differs from the house by 0.5 cm to `--tolerance`, accepted) or `needs_confirmation` (confidence below `--threshold` for a changed or new value, or differs from the house by more than `--tolerance`).
**Adoption** goes through #260: `import` writes the alternative `<house>.alts/capture-<date>.yaml` (ops plus a `capture:` block holding the suggestions and confirmations; `alt compare` works on it). `capture adopt` and `alt adopt` both refuse (exit 3) while a dimension needs confirmation. Confirm with `capture confirm c3` (all its dimensions) or `c3.width 1.04m` (one, with a corrected value in metres, cm or mm; the ops are rebuilt with it), or log a guided measurement (#262, `measure record <opening id> 104cm`) of the same house element: `list` and `adopt` pick it up and use the measured value. A new element has no house target, so it is confirmed with `capture confirm`. Adoption merges like `alt adopt` (conflicts write nothing; the previous house is kept as `original-<date>`).
**Apple RoomPlan** (#389, `src/io/roomplan.ts`): `import` also reads a CapturedRoom or CapturedStructure JSON export (surfaces and objects with `dimensions`, a column-major 4x4 `transform`, `category`, `confidence` high/medium/low = 0.9/0.6/0.3, `parentIdentifier`, `story`; `sections` labels). Plan = (x, -z). Walls within 3 deg of the dominant direction (or square to it) are squared, ends within 20 cm of a corner meet. Doors, windows and openings go onto their parent wall (sill above the storey's lowest wall bottom). Objects map to library types (storage: sideboard, oven/dishwasher/stove: kitchen, washerDryer: washer, sink: washbasin, fireplace: box, stairs: `stair.add`). Each `story` goes to a house floor from `--floor` (or the lowest) up; a storey above the top floor is a `floor.add` (`scan-f<story>`). Per floor a `floor` suggestion carries the ceiling height (median wall height, `floor.set height`), and closed wall loops become `room` suggestions (`room.add` points) named from a section label or their objects (bed: Bedroom); a house room under one keeps its name and is reshaped only when its outline changed.
**Re-import** (#389): importing a file whose name matches an earlier capture (or `--over ALT`) is a dry run that lists what changed since it (moved ends, lengths, areas, new and gone) and what the house keeps (`kept`: confirmed wall length/position/angle, floor height or room size; room names people gave). `--write` saves a new alternative, carries confirmations whose value stayed within the tolerance, and marks the earlier unadopted one superseded. Changes past the tolerance still need `capture confirm` before `adopt`.
**Walls, doors and windows from an underlay picture** (#590, #612): `hs capture house.yaml trace [--floor ID] [--scale-ok] [--min-confidence 0.5] [--skip c4,c7] [--no-openings] [--name N] [--write] [--json]` finds solid and double-line walls in the floor's underlay (PNG, not interlaced; crop, width, position and turn are followed) and lists them with a confidence, `+` kept and `-` left out. It writes nothing without `--write`, which saves the kept ones as the alternative `trace-<floor>`; then `capture adopt --alt trace-<floor>`. The scale must be right: it is refused (exit 2) unless the picture is `locked: true` or you give `--scale-ok`, so check the width against a known length first. Look at the list beside the picture and `--skip` what is furniture, a border or a dimension line. Ids are the same on every run of the same picture and house. Traced walls are marked guessed (`estimated`, with the picture as source); `capture confirm c3.length 3.62` puts in a measured length and marks it confirmed. Existing walls are never changed or doubled (parallel within 30 cm counts as the same wall). Slanting and curved walls are missed. **Openings** (#612): two new walls in line with a gap between them become one wall with an opening when the gap shows a door (a quarter-circle swing: hinge and side are written; two leaves: `style: double`, with the side they open to; or two sliding leaves: `style: patio` in a wall 20 cm or thicker, else `bypass`; or nothing, in 0.6 to 1.15 m), a window (two or more thin lines across it) or a plain passage `open` (one line, or nothing in up to 2.2 m). Each is listed with a word, `clear`, `likely` or `unsure`; anything else in the gap, a wider gap, a house wall there, or a place the 10 cm wall rule refuses stays a gap. Width comes from the picture, read from its grey values finer than a pixel (#677): the edge is half way from paper to ink. Many plans have a line on each jamb, half of it over the opening (2 cm in all on this program's own sheets) and unseen in a black wall; where the door swings end inside the ink, those jambs, and the windows', are moved out by as much. Without such a swing the width stays that much narrow. Nothing is rounded to a nicer size; sill, head and door height are the house's defaults and are not written; `width` and `offset` are marked guessed. `--skip` of an opening leaves the wall whole, of a wall skips its openings too; `--no-openings` gives walls only. **Outer walls** (#678): a new wall with the outside on one side and a closed area on the other gets `outer: true` (in the JSON `data.outer`; `outside: {marked, unmarked: [{id, why, at?}], courts}` sums up). Left unmarked and listed: `open` (the walls close nothing in), `beyond` (toward an area that is not closed, a passage open at its end or a niche under 3 m wide), `edge` (the picture ends beside it), `mixed` (one line that is outer along a part only: `wall.split` it at `at` and mark the outer part). A closed courtyard cannot be told from a room: its walls are not marked, and an area ringed by walls as thick as the outer ones is named. It goes by the walls that are kept, so `--skip` can change it. A 2-line window drawn flush with both faces of a double-line wall cannot be told from the wall and is missed. Tried on made-up pictures only, no real scans. The editor has the same as Trace walls in the Underlay tool. Code: `src/core/trace-plan.ts` (picture to walls, pure), `src/core/trace-edges.ts` (faces and jambs finer than a pixel), `src/core/trace-openings.ts` (what a gap shows), `src/core/trace-suggest.ts`, `src/core/trace-fit.ts` (the house's own checks), `src/io/png-read.ts`, `src/app/trace-{run,review}.ts`; made-up plans with counted hits and misses in `test/trace-plan.test.ts`, `test/trace-sizes.test.ts` (widths and thicknesses against the house drawn) and `test/trace-openings.test.ts` (`TRACE_TALLY=1` prints them).
Not yet: photo/image registration (underlay calibration #224 is the starting point), Polycam and E57/PLY point clouds, finish and material suggestions, curved walls (RoomPlan curves are taken as straight, with a warning). The editor has a review of its own (above, #389). Code: `src/io/capture-import.ts`, `src/io/roomplan.ts`, `src/core/capture-suggest.ts`, `src/core/capture-rooms.ts`, `src/cli/capture.ts`; fixtures `test/fixtures/capture/` (`roomplan.json`, `roomplan-moved.json` are fictional).

## Saved views and walkthrough paths (`views`, G3 #258, first slice)
Project scope, in the house file: `views: [{id, name, camera: {position: [x,y,z], target: [x,y,z], fov?, ortho?}, floor?, cutaway?, layers?: [lighting|temperature|availability|problems|energy|robots|network|air_quality|security|water|occupancy], building?: whole|through|cut|off, travel?, hold?}]` (house coordinates, metres; `travel`/`hold` time the editor's tour, format.md; `cutaway: true` = walls near the camera cut away; `layers` = exactly these on; `building` = how the building round the home, `site.within`, is shown) and `paths: [{id, name, duration?: seconds, views: [view id ...]}]` or `keyframes: [{at: seconds, camera, floor?, cutaway?, layers?, building?}]` (one of the two). Views are evenly spaced over `duration` (default 3 s a leg); keyframes keep their `at`, stretched to `duration`. Schema and normalize check them (unknown layer, duplicate id, a path naming a missing view, `at` not increasing).
Change views with edit commands (`hs edit`, one batch, comments and ids kept): `view.add {name, camera, id?, floor?, cutaway?, layers?, building?, travel?, hold?}`, `view.set {view, name?, camera?, floor?, cutaway?, layers?, building?, travel?, hold?}` (null removes all but the camera), `view.move {view, to}` (0 is first) and `view.delete {view, drop_refs?}` (refused while a walkthrough uses the view; `drop_refs` takes it out, and removes a path left empty). `floor` is a floor id or `all` (the whole house and garden). `hs views house.yaml list [--json]` shows them. `hs views house.yaml export-path <id> [--fps 30]` prints JSON `{path, fps, duration, frames, keyframes:[{frame, t, camera:{position,target,fov?}, floor?, cutaway?, layers?, building?, view}]}` sampled for a renderer: each leg eases in and out (smoothstep), the target moves straight, the camera turns about it by the shortest arc, floor/cutaway/layers/building switch at a leg's halfway point. Exit 4 for an unknown path.
Viewer 1.5 (`getView()`, `setView(view, {transition: ms})`, `playPath(waypoints)`, `stopPath()`; maths in `src/viewer/view-tween.ts`, shape in `src/core/views.ts`): a transition of 0 or `prefers-reduced-motion: reduce` jumps; `fov`/`ortho` are stored and interpolated but not applied by the viewer yet. Device scope (this browser, `localStorage` key `home-studio-views:<project>`, same shape; `src/viewer/view-store.ts`): on an id or name clash the project's view wins unless the device view has `override: true`.
The editor (#387) has a Views button in the display column: save the camera, show, rename, update, reorder and delete, one undo step each. It applies `fov`, shows an `ortho` view in the Plan (`ortho` = metres shown top to bottom) and remembers each house's last camera in the browser (`localStorage` `home-studio:camera:<house>`, never in the file). It neither sets nor changes `layers`.
The same panel plays a tour of the views or a turntable and records it as an MP4 or WebM video (#404, in the browser); `hs film` makes one from the command line (#936, [film.md](film.md)).
Not yet: card integration (presets/`views`, #298), ortho in the viewer, per-leg holds and easing in the viewer and in `paths` (only the editor's tour uses `travel`/`hold`).

## Heat loss (`heatloss`, #591)
`hs heatloss house.yaml [--room R] [--outdoor -18] [--indoor 21] [--ach 0.5] [--history f.json] [--json]`: per heated room W, W/m² and each element's share (walls less openings, windows, doors, roof or cold attic, floor on the ground or over unheated space, ventilation); the house's W, W/m², W/K; `assumed` lists every default U and guessed λ. On a floor with `above: closed` the ceiling borders a heated neighbour and counts as no loss (`neighbourCeiling` in `--json`), and on a lowest floor with `below: closed` so does the floor (`neighbourFloor`); say so when you report the number. Settings and U-values (`u`, `layers`, `construction` on walls, roofs, floors, windows and doors; `heat:` at the top): docs/format.md, Heat loss. `--history` takes fake or exported samples from a file; nothing contacts Home Assistant. Code: `src/core/heat-spec.ts` (U, λ), `src/core/heatloss.ts` (estimate, `historyFit`), `src/cli/heatloss.ts`.

**Editor**: **Studies ▸ Heat loss per room**: the numbers of `heatloss` without options, as a table per room with the total and what was assumed.

## Architectural lighting (`lighting`, G2 #257, first slice)
`hs lighting house.yaml [--floor F] [--room R] [--plane 0.8] [--step 0.2] [--json]` gives, per room, illuminance (lux) min/avg/max and uniformity (min/avg) on a horizontal plane `--plane` m above the floor (default 0.8 = the work plane; 0 = floor), total lumens, W/m² when the room's lamps give `watts`, and an advisory flag `ok|low|high|no-target`.
**Lamp keys** (format.md, Lamps): `kind: spots` (recessed; per-spot `lumens`, `beam` deg, `kelvin`, `profile`), `kind: strip` (`points`, `lm_m`, `z`, `dir` up|down|out, `kelvin`). Other kinds count when they give `lumens` (or `watts`, at 90 lm/W): without a `z`, `ceiling`, `pendant` and `chandelier` at ceiling-0.3 m (a `ceiling` lamp shines down only, a 120° beam; pendants and chandeliers all round) and the rest at 1.5 m, all round. The report's last lines say this. A lamp is counted (lamps, lumens, watts) in the room whose outline holds its position; its light goes wherever walls let it (a room with no lamp of its own shows `lamps: 0` and the spill). Solid wall blocks; a window passes light between its sill and head, an open passage and a hole without a leaf let it through, a door drawn open (`door: {open: 90}`) lets it through below the door's height, a closed door blocks (glass in a door is ignored); furniture, stairs and blocks cast no shadow. A lamp with no output stated is listed as not counted.
**Set them with commands**: `{"op":"lamp.add","floor":"ground","kind":"strip","points":[[1,1],[3,1]],"lm_m":400}` and `lamp.set` with `lumens`, `lm_m`, `kelvin`, `beam`, `profile`, `dir` (and `out` for `dir: out`); null removes a key. A strip takes two or more points.
**Editor**: a selected lamp's Light section edits these; "Show light levels on the plan" there, or **Studies ▸ Light levels**, draws banded lux on the plan 0.8 m above the floor with a room card (docs/ui-menus.md). Same numbers as `lighting --plane 0.8`.
**Maths** (`src/geom/photometry.ts`, pure): E = I(θ)·cos α / d². I(θ) comes from the profile (linear table, rescaled to the lumens), else cosine power I0·cos^n θ with I(beam/2) = I0/2 (the lower-cost fallback, also the viewer's SpotLight cone), else isotropic. A strip is split into 10 cm Lambertian pieces for the room grids. Direct light only: no reflections (so `dir: up` coves give no lux yet), no daylight.
**Targets (advisory, average lux on the work plane, typical values not a standard)**: kitchen 300-500, bathroom 200-300, office/study 300-500, living 100-150, dining 150-200, bedroom 100-150, hallway 100-150, utility/garage 100-200; `low` below the range, `high` above 1.5x its top. Rooms are matched by key or name (English and Swedish words); others are `no-target`.
Reflected light is a room average from the lamps in the room (lumen method, reflectances ceiling 0.7, walls 0.5, floor 0.2; a flush ceiling fitting shines down evenly; #634). Not yet: cove light, reflectances from materials, wall washing on walls (vertical planes in the report), daylight vs night comparison, outdoor beams, emissive-material lighting, IES files, asymmetric profiles, shadows from furniture and blocks, a live HA door state. Code: `src/geom/photometry.ts`, `src/geom/light-blocking.ts`, `src/core/lighting.ts`, `src/cli/lighting.ts`, `src/app/{lighting-overlay,panel-lighting}.ts`.

## Twin completeness (`completeness`, O3 #318)
`hs completeness house.yaml --snapshot f.json [--json]` (MCP: `knowledge` with `ask: completeness`, one snapshot). Per category (lamps, motion, leak, climate, switches, media, cameras, windows, doors, rooms, areas, devices): modelled, bound, unbound, unresolved (bound to something the snapshot lacks), excluded, HA-only (unplaced), ambiguous; an overall score `(bound+excluded)/(modelled+HA-only)` and the top 5 next steps. `health --snapshot` adds one info line (source `completeness`).
Mark a room, window, door, lamp or device that has no HA twin with `ha: none` in the house file (`{id: w-hall, type: window, ha: none}`): it counts as complete and commission stops proposing for it. Set it with `ha: "none"` on `opening.set`, `room.set`, `lamp.set`, `device.set`, `item.set` or `sensor.set` (`null` counts it again); given alone, nothing else about the thing changes. In the editor, House has "Missing from the twin" with "Not instrumented" per entry. Unbound without the mark is missing; a binding to a missing entity is unresolved. Code: `src/core/completeness.ts`, `src/cli/completeness.ts`.

## A house on this computer and in Home Assistant (`ha status`, `ha draft`, #810, #811)
Start with `hs ha status house.yaml --json` (reads only): `state` is `in-step`, `draft-newer`, `published-differs`, `computer-newer`, `ha-newer`, `both-changed`, `never-sent`, `other-instance` or `not-reachable`, and `next` is `push`, `pull`, `merge`, `publish` or null (a person chooses). Exit 0 answered, 1 not reachable.
`hs ha draft house.yaml push|pull [--dry-run]` sends or fetches the draft and refuses when the other side changed. When both changed: `hs ha draft house.yaml merge --json` lists `incoming`, `outgoing` and `questions` (`{key, mine, theirs}`, exit 2); answer each with `--mine <key>` or `--theirs <key>`, then add `--write`, then `push`. Do not choose for the owner: show them the questions. `locked` names confirmed measurements that need `--unlock` with the owner's say-so. Never use `--force` to get past a refusal without asking: it replaces one side. `other-instance` means that the house was last in step with another Home Assistant (`other.match` is `other`), or that a new address does not tell (`unknown`): `push`, `pull`, `merge`, `publish apply` and `publish rollback` then stop, whatever `--force` says. Ask the owner which one is meant, and only then add `--this-instance`. None of these publish. See docs/ha-connection.md.
`hs ha draft house.yaml changes --out batch.json` (#815) writes what changed in Home Assistant's draft since the last sync as operations for `edit`, for a house made by replaying batches. Reads only. Exit 0: the batch was replayed and gives the same house (comments aside); 5: some changes have no operation, `notCovered` names them, and nothing is written without `--partial` (`edit` then needs `--partial` too). Say to the owner what is not covered. `locked` lists confirmed measurements: `--unlock` at the replay only with the owner's say-so.
`{"op":"id.set","id":"ground.walls[0]","to":"w-north"}` gives a wall, opening, room or any listed thing an id, another one, or none (`null`); refused when the file names it by the old one.
The pictures, models and heights file that the house names go with it (#813): `files` in the status counts and names them, and the same text with another picture is `computer-newer`, `ha-newer` or `both-changed`. `push` sends them; `pull` adds what is missing here and leaves a different file alone unless `--replace-files` is given (ask the owner first; the old one is then in History). In `merge` a file is the key `file:<path>`.

## Drift between model, Home Assistant and the published build (`drift`, K12 #289, first slice)
`hs drift house.yaml --snapshot f.json [--previous old.json] [--links links.json] [--target dir:<path> | --manifest m.json] [--json]`. Never writes. Exit 2 when there is a warning.
**HA side** (bindings from the house file and confirmed `--links`, against K1's snapshot): `ok`; `renamed` (the old entity_id is gone but the same registry id or unique_id is now another entity_id; the old identity comes from `--previous`, or `registry_id`/`unique_id`/`platform` on a link); `removed` (in neither registry nor states, or disabled; not judged when the entity registry was not read); `new` (an unbound entity on a device that has a bound entity, or in a room's HA area for light/cover/lock/binary_sensor/switch; hidden, disabled and diagnostic entities skipped); `stale` (unavailable longer than #267's 6 h limit, or a sensor silent that long); `temporarily-unavailable` (unavailable for less). A deployed binding that the house no longer holds and HA no longer has is reported against `publish`.
**Model side**: with `--target` or `--manifest`, the house is built in memory (as `publish plan`) and its version compared with the deployed one: `in-sync`, `changed` (`unpublished-model-change`, listing files added/changed/removed and bindings added/removed), or `not-deployed`.
Each finding has `category`, `evidence`, `source` (model, link, deployed, snapshot) and `action.target`: `health`, `commission` or `publish`. `--json` adds `proposals`: rebind commands in E2's format (`lamp.set`, `device.set`, `opening.set`, with `undo`); a renamed/removed confirmed link or non-primary role has no edit command, only a note. `health --snapshot` adds source `drift` (warnings, info for new/temporarily-unavailable); `publish status --target ... --snapshot f.json` prints a one-line drift summary (`driftSummary`).
The editor shows the Home Assistant side in House settings, "Links to Home Assistant" (docs/ha-connection.md). A rename is recognised by one rule there, here and in `ha sync`: `src/core/entity-identity.ts`.
Not yet: element-level model diffs (which wall or item changed since the last publish: a deployed manifest holds file hashes only, not the house), config-entry and integration removal evidence. Code: `src/core/drift.ts`, `src/cli/drift.ts`, `src/ha/house-links.ts`.
## Investigate history and automation activity (`investigate`, K7 #284, first slice)
`hs investigate house.yaml --history f.json [--traces f.json] [--snapshot f.json] [--tz ZONE] [--window-ms 2000] [--json] why <entity> [--at ISO]` or `room <room> --from ISO --to ISO`. Reads files only; never contacts HA and never replays a service call.
**History file**: `{history: {entity: [{state, at, context?: {id, parent_id, user_id}}]}, gaps?: [{start, end}]}` (GET /api/ha/history plus HA contexts; playback reads the same file). **Traces**: HA automation traces as `query automations --traces` takes them; a run's `context` ({id, parent_id, user_id}) ties it to the changes it made.
**Two kinds of link, never mixed.** `RECORDED`: HA's context chain proves it (the change's context.id = the run's context id; parent_id leads through runs and changes back to a trigger; `user_id` = a person acted, `origin: manual`). `INFERRED`: timing only (a change in the same room within the window, or a trace that lists the entity but has no context) with a confidence below 1 and the evidence; it is listed apart and never counts as a cause. When a chain cannot be followed (the parent's trace expired, the change is outside the history, a recorder gap) the answer says `UNKNOWN` with the reason; a change with no user and no parent is `no-recorded-cause` (a physical control, a device or HA itself).
`why` gives the chain nearest cause first, then inferred candidates. `room` gives ordered events (state changes and automation runs placed in the room by bound thing, else HA area) each with its links. Exit 3 when `why` finds no change. Code: `src/core/investigate.ts` (pure: `investigate`, `why`, `roomEvents`), `src/core/investigate-evidence.ts` (adapters: `toPlaybackHistory`/`playbackMarkers` for E5, `explorerEvidence` for E6, which lists recorded `caused` apart from `possiblyCaused`), `src/cli/investigate.ts`.
`investigate()` also takes `runs` (runs the logbook recorded, used when their trace is gone) and, per history point, `logged` (the cause the logbook names when the context id is not known); `why` then gives `end` (`user`, `trigger`, `no-cause`, `trace-gone`, `parent-gone`) and `gap` (the recorder gap the change lies in or came within 5 min after).
**Live**: `GET /api/ha/why?house=&entity=&at=` on the dev server (`src/ha/why.ts`, read-only) answers for Live's "Why did this change?" (docs/ha-connection.md). The CLI still reads files only.
Not yet: statistics (long-term) as evidence, a room's whole timeline in Live, UI in the E6 explorer, wall-level objects.
## Reconciling HA registry changes (`ha sync`, K3 #280)
`hs ha sync house.yaml --from old.json --to new.json [--json]` compares two K1 snapshots (`GET /api/ha/snapshot`) and prints what changed: **renamed** entities (same registry `id`, else same `platform`+`unique_id`; old id -> new id), **moved** (entity area or device changed) and moved devices, **removed**, **new** and state changes, plus *discovery candidates* (new entities nothing binds, with E2's suggested target) and **proposed binding changes** for the house: `rebind` (a bound entity was renamed; carries E2 edit `ops` and `undo`), `flag-removed` (a bound entity is gone: rebind or unbind), `review-area` (a bound entity moved to another area than its room's). Nothing is written and nothing is sent to HA: apply a rebind's `ops` through an ordinary edit batch (`edit --write --expect`). `--ops` prints the renames as one edit batch instead of the report. `ha.relink {entity, to}` changes an entity id everywhere the house file names it (windows, sensors, climate and the rest); an installation history keeps its earlier entries. Two snapshots of different Home Assistants are not compared. A stale or entity-less new snapshot never judges removals.
Code: `src/ha/registry-sync.ts` (pure `reconcile`, `applyEvent`; driver `RegistrySync`), `src/cli/ha-sync.ts`. The driver folds websocket events (`entity_registry_updated` create/update/remove incl. `old_entity_id`, `device_registry_updated`, `area_registry_updated`, `state_changed`) into a working snapshot, coalescing `state_changed` per entity per tick; if events are unavailable, a gap (`seq` jumped) or a `reconnect` is seen, or an event cannot be applied from what it carries, it does one full snapshot refresh, at most once per `minRefreshMs` (default 60 s; injectable clock and transport, read-only transport).
The editor does not use this driver: its dev server keeps the snapshot up to date itself (`src/ha/snapshot-source.ts`, which reads the registries again after a registry event) and House settings lists and repairs what no longer matches (**Links to Home Assistant**). Home Assistant's registry events carry the old values in `changes`, so anything but a rename needs a read.

## Model-derived HA entities (`entities`, K8 #285)
Opt in with a top-level block in the house file; default none (a house without it exposes nothing and publishes byte-identically):
`ha_entities: {room: [area, volume, ceiling_height, open_windows], floor: [area, open_windows], house: [floor_area, open_windows, model_freshness]}` (any subset; schema/house.schema.json, format.md). Per-room opt-out: `except_rooms: [<floor>/<room key> | <room key> | <room name>]` gives those rooms no room sensors; floor and house totals still count them; an entry that names no room is a warning in `hs entities` and `publish` (`exceptRooms` in derived-entities.ts).
`hs entities house.yaml [--snapshot f.json] [--target dir:<path>] [--json]` prints each entity: `unique_id`, name, `device_class`, `unit_of_measurement`, `state_class`, `state`, `availability` and `attributes.provenance` (`revision` = the deployed manifest's version, read with `--target`, else `unpublished`; `build_id`; `published_at`; `computed_at`).
**unique_ids** are `home_studio:room:<floor>/<room key>:area` etc., from the floor id, the room `key` and the quantity, never from names: a room rename or a moved wall keeps the entity, and a deleted room's id just stops being listed. Do not change a room `key` casually: it is the entity's identity.
**Values**: area is the room outline's area; volume = area x the floor's ceiling `height`, or under a sloping ceiling (the floor's `ceiling:`, from its roof or given) the volume under the slope (`roomVolume`, src/geom/room-volume.ts, shared with heatloss; attributes `ceiling: sloped`, `mean_ceiling_height`, `min_ceiling_height`; `ceiling_height` stays the floor's height, the top of the slope); floor/house area sum the rooms (house: the main building's floors; each detached building gets `home_studio:building:<name>:floor_area`). `open_windows` counts the windows bound to a contact entity (`entity:` on the opening), each entity once, where the K1 snapshot says `on`/`open`; it is **unavailable** (never 0) without a snapshot, with a stale/disconnected or old (>10 min) one, with no bound window in scope, or when a bound entity is missing or `unavailable`/`unknown`. `model_freshness` is the deployed manifest's publish time (timestamp), unavailable when unpublished; `in_sync` says whether the deployed build id is the house's current one.
**Shipping**: `publish plan|apply` adds `derived-entities.json` (`{schema: 'home-studio/derived-entities', version: 1, revision, entities}`) to the matched build only when `ha_entities` is set. That draft copy is deterministic: revision = build id, no clock, geometry values filled, live values (open windows, freshness) null with `inputs` naming the entities to read. Selecting other entities does not change the build id.

**Spatial sensors (O5, #320)**: `ha_sensors:` (see format.md) defines counts, average/min/max/sum and time thresholds over the entities bound to windows, lamps, devices etc. in a floor, room or outside, optionally only in occupied rooms. `home-studio sensors <house> list|preview [--snapshot f]` shows inputs and values. Only `publish: true` definitions ship (in `derived-entities.json` as `sensor:<id>` with `attributes.spatial`: formula, inputs, filter_inputs, unbound); the draft state is null and the consumer evaluates the formula live. Unbound/unavailable inputs are listed; none usable means unavailable, never 0.
**In Home Assistant**: Publish carries the file; ha-home-studio makes one sensor per entry from the **published** version only (never the draft), with the file's units and classes and provenance attributes (`revision`, `published_version`, `published_at`). A rename keeps the entity id (same unique_id), an entry a new publish drops is removed from the entity registry (also a disabled one), going back to an older version gives its values, a restart reads the active version again, a disabled sensor is never written, and a derived sensor is never an input of another. Studio's pickers, suggestions and matching leave them (and the sun sensors) out; an existing link to one is kept and reported by the House tab and by `health --snapshot` (`ha-own-output`). Its bridge capability `derived_entities` (K4, #281) says which sensors exist and from which version. See docs/ha-connection.md (Model-derived sensors) and ha-home-studio's docs/bridge.md.

## Where the house stands (site.geo)

`hs geo house.yaml show` prints the placement. To place it on a building of the map, `hs geo house.yaml fit --building <osm way id | lat,lon>` lists the directions with their errors without writing; check `verdict` (`good`, `similar`, `other`), `tied` (more than one: ask the owner which way the entrance faces) and `sameShapeNearby`, then `--write` (`--direction N` for another). `matched` says what of the house was compared: walls or roof (eaves), terrace and porch roofs by name, without small bays, or the rectangle round it; a right-angled house and building are laid square to each other. It sends the way number or point to Overpass only when `site.context` lacks the building: ask the owner first. It never resizes or mirrors the house, and a `good` fit on the wrong house looks the same as on the right one, so do not say the house is found. The editor's way is House settings ▸ Place on map ▸ **Place on the map…**.

**What the map account gives** (#928): `hs geo account` asks each Lantmäteriet product once, direct services and downloads, and lists `state` (`answers`, `not ordered`, `login refused`, `unclear`, `not asked`) with the command that uses it. It sends the account to Lantmäteriet and nothing of any house; run it before the fetches. `geo fetch-context --source lantmateriet` takes the municipality's downloaded buildings file when Byggnad Direkt answers 403 and says so (`product: download`, `note`). What each fetch sends: docs/map-sources.md.

**The aerial photo under the plan** (#929): `hs geo house.yaml fetch-photo` alone sends and writes nothing and says what it would. `--list` sends the box round the plot to Lantmäteriet's open catalogue and lists the photos (`date`, `leaves`, `metresPerPixel`, `covers`); `--write` fetches the newest one in colour, or `--leaves off` (ground, hedges, shores), `--leaves on` (crowns), `--year N`, turns it to the model's axes and places it, locked, as the ground floor's `underlay` with its credit. It needs `site.geo` or survey points with a system, and "Ortofoto Nedladdning" on the account. A picture that is there already stays unless `--replace`. Read `accuracy` and `warnings`. What is traced from it is `guessed`.

**Check outlines against the photo** (#930): `hs preview house.yaml --view plan --floor site --underlay --out site.png` draws the ground floor's reference picture under the site plan. Surfaces become see-through and every outline is drawn over the photo: yellow the outer walls, dashed orange the roof's edge (what a photo from above shows of a house), light blue the garden. `underlay` in the answer names the picture, `--bounds x0,y0,x1,y1 --pixels N` goes closer, and the credit is written in the corner. Works for any underlay kept in the house's folder, a scanned site plan too, but not for a web map, which is never kept. Without the option the picture is as before.

## The apartment house a flat is in (site.within)

`hs site house.yaml within` shows it. `hs site house.yaml within --building <osm way id | lat,lon> --on-floor 3` lays the flat against the walls of that building of the map (the ways best first, `--direction N` for another), places the house on the map and reads floors, height and roof from OpenStreetMap's tags; without a map, `--size 36x14` or `--outline '[[x,y],...]'`. What was not known is listed under `guessed`: ask the owner for the number of floors, the flat's floor and the roof, and set them with `--floors`, `--on-floor`, `--floor-height`, `--roof`. Its windows: `--windows yes|no`, `--window-spacing`, `--window-width`, `--window-height` and `--window-sill` in metres; those not named stay. Dry run unless `--write`; it asks Overpass only when `site.context` lacks the building, so ask the owner first. `windowsFacingTheBuilding` in the answer means the flat lies the wrong way or too far in. Facade and section drawings, exported plans and sheets, and `photo` show the flat without the building. As an edit: `site.set {within: {on_floor: 3}}`, merged key by key. Never set `site.grade` beside it: the ground follows from the floor. To move the flat in the building, move `outline` the other way (and `site.geo`'s `anchor` with it); the flat's own coordinates stay.

## Sun sensors for HA (`sun --table`, K10 #287)
Opt in per element: `ha_entities: {sun: [windows, terraces]}` (every outer window / every terrace and deck), or list elements: an opening's id or reference (`main.south`, `south`, `main.walls[2].openings[0]`), a terrace's id or name. `hs sun house.yaml --table [--at ISO] [--json]` shows what ships: each element in sun or not at `--at` and its sun minutes that UTC day; entries that name nothing are listed as unresolved.
**The table** (src/core/sun-table.ts, `sun.json` in the publish draft): per element 53 rows (day-of-year buckets of 7 days, sampled at the middle day) of 96 slots (15 min of the **UTC** day, sampled at the middle), one character each: `.` night, `-` the sun is behind the facade, `#` blocked by a modelled obstruction, `A`..`S` direct sun with incidence 5° × (code − A) from the surface normal (a terrace's is the vertical). Rows are run-length coded (`38.4-6#AB2C…`); about 2 KB per element. Blocks the sun: walls of every floor and building, roof slopes, the `site.context` neighbours (prisms of footprint and height) and the terrain. Not yet: gables, balconies, trees, fences, weather. A window is sampled at its centre, a terrace at up to nine points 0.1 m over its top (in sun when half are). It agrees with `hs sun` (H6) within the bucket's few days.
**Provenance**: `revision` = the model's build id (twin.json's `build.id`), `computed_at` = the house file's time (so a draft's bytes do not change by themselves), `valid_until` = two years later. Without a location (`site.geo`) the elements are listed with `days: null` and `available: false`. **No coordinates** are in it: no lat/lon, time zone or address; only the UTC sun times imply roughly where the house is.
**In HA** (ha-home-studio, `sensor.py`): per element a `<name> sun` binary sensor (on in direct sun; `sun_until`, `next_sun`, `incidence`) and a `<name> sun minutes today` sensor (HA's local day), recomputed every minute from the active version's `sun.json` with HA's clock, so it works while Studio is closed. Unavailable when the active version has no sun.json, its revision is not the active twin.json's build id, it is past `valid_until`, or it says unavailable. `home-studio publish ... --target dir:|ha`, the builder's upload and Studio's in-HA Publish (the panel) carry the file.

## Hidden infrastructure (`hidden`, H9 #268, first slice)
A floor's `hidden:` list holds runs of `kind` wire|pipe|heating|drain|stud|insulation, each with a stable `id` (unique in the house), a plan `path: [[x,y],...]` and/or `in_wall: {wall: <wall id>, along: m | [m, m] or points: [[m, m], ...], depth: m, side: left|right}`, `z` (m above the floor, a number or [low, high]; default the whole wall height), `size` (diameter/width, m), `confirmed:`/`guessed:` (quantities `position`, `depth`, `size`, or `all`, same meaning as certainty marks) and `note`. `hidden_export: true` at the top level lets public exports carry the runs.
`hs hidden house.yaml list [--floor F]`, `at <wall-id> <along> <height> [--clearance m]` ("is it safe to drill here?": conflicts within the clearance, default 0.05 m, a stud within its width; each says whether its position is confirmed or guessed; exit 3 on a conflict) and `section <wall-id>` (runs in the wall's vertical cut, left to right; no distances, since a cut has no point to measure from, and a stud is given as its place and width). `along` is metres from the wall's start; walls are named by their `id:` or `floor.walls[n]`. `--json` on all.
**Moving and reshaping**: building ops take the runs along. `group.move` and an in-place mirror move a `path` only when all of it is in what moves (`runs`; else `runs_left`). Runs in a wall follow `wall.split` (divided if they cross it), stay at their place when the wall is shortened (off the wall: they become a `path`, `runs_off`) and go with `wall.delete` (`runs_removed`). Confirmed runs are guarded like walls and items: unlock `<id>:position|depth|size`.
**Privacy**: photos and receipts go in the private records sidecar `<house>.records.yaml` under the run's id (`hs records house.yaml set <run-id> photos+=a.jpg receipts+=r.pdf`); they are never exportable. The runs themselves are left out of GLB, twin.json, the viewer bundle and the publish draft unless `hidden_export: true`, and then without notes.
**Changing runs** (`hs edit`, the same commands the editor uses): `hidden.add {kind, floor, path}` or `{kind, in_wall: {wall, along | points: [[along, height], ...], depth?, side?}}` with `z`, `size`, `confirmed`, `guessed`, `id` (one is made: wire-1); `hidden.set {id, ...}` (the `in_wall` keys given are changed, `null` removes a key); `hidden.delete {id}`. A quantity marked `confirmed` changes only with `{"op":"unlock","quantities":["wire-1:position"]}` (CLI: `--unlock wire-1:position`), only on the owner's say-so; it then loses the mark unless `reconfirm`. Never enter a run you have not been told or shown: a guess is `guessed`.
Not yet: runs across floors (a riser), wall-to-wall routing, a clash check with new openings, moving `path` runs with a moved building, photo handling beyond `hs records`.
## What is planted (`garden list`, #1014)
`hs garden list house.yaml [--json]`: read-only, everything planted, bed by bed: the plant, its variety, when it was planted, how many and the thing's uid. "no plant yet": the file does not say which plant it is. JSON rows: `{uid, src, kind, name, bed, plant, cultivar, planted, count, at}`, null for what is not said or not known. `kind: bed` is a plant listed under a drawn bed's `plants`, and its `uid` is the bed's. A thing whose middle lies inside a drawn bed has that bed.

## Does each plant fit its place (`garden fit`, #1015)
`hs garden fit house.yaml [--bed <name|uid>] [--json]`: read-only. Each plant with a record in `library/plants` against its place, bed by bed, problems first: `problem` (not expected to do well there), `caution` (look at it), `note` (worth knowing). It is advice, not a fault, and moves nothing.
- **hardiness**: the plant's zone against `site.climate.zone`. No zone on the plot: one note, and hardiness is not judged; ask the owner for it, never work it out. A perennial's letter (A to D) is no zone and is judged only for C and D whose record names a zone. **sun**: as `sun --beds`, also for each tree, bush, hedge and planting where it stands; without `site.geo` it is left out and one line says so. **soil**: the bed's, else the plot's. **moisture**: only where the bed says it. **space**: nearer a building, fence or plot edge than half the grown width, two woody plants nearer than half their widths together, a bed whose listed plants need more than its area.
- A finding that rests on a guess in the plant record has `certainty: guessed` and says so: pass that on. `record_note` is what the record says besides; read it when a cultivar is named, as it may differ from its species.
- JSON v1: `{version, zone, sun, garden: [finding], groups: [{bed, name, plants, findings}], counts: {problem, caution, note}, judged, unknown: [{plant, count}], no_plant}`; a finding is `{level, kind: hardiness|sun|soil|moisture|space, uid, src, bed, plant, who, what, text, used, certainty, record_note?}`. `text` is the whole sentence, `used` the numbers it was judged by, `bed: null` in no bed, `plant: null` about a whole bed or the garden. Exit 4: no such bed.
Code: `src/core/garden-fit.ts` (`gardenFit`, `fitSun`, pure).

## The garden's year and its gaps (`garden calendar`, `garden gaps`, #1014)
`hs garden calendar house.yaml [--bed <name|uid>] [--json]`: read-only. One line per plant per drawn bed with 36 characters, one for each third of a month from early January: `*` in bloom, `o` berries, `a` autumn colour, `f` leaves, `w` winter interest, `.` nothing. What stands in no bed is "elsewhere in the garden". Under each bed and for the whole garden: how many plants are in bloom, and how many offer anything, in each third (`.`, 1-9, `+`), the gaps and the peak. `hs garden gaps house.yaml [--json]` prints only the gaps and peaks, in sentences ("Front border: nothing in bloom from late June to mid August").
- **Gaps**: at least two thirds with nothing in bloom (looked for April to September) or nothing at all to look at (April to October; said once, not also as no bloom), and whether there is anything in winter (November to February; March is in neither question). For beds and the whole garden, not for "elsewhere in the garden".
- **Peaks**: at least 3 plants and 60% of those that flower are in bloom at the same time, for at most three months, while the same bed has a bloom gap and flowers in at most half of April to September (`kind: together`); or at least 3 and 80% do all their flowering within two months (`kind: span`). At most one for a bed or the garden, none for "elsewhere in the garden". The sentence says when the bed lacks bloom; it names no plant to add.
- **Zone**: every period is the plant library's, for zone 3. It is not moved to the plot's zone yet; `reference` (`{zone, site_zone, differs, note}`) and the last line of the text say so. Pass that on when the plot is in another zone.
- **Unknown plants** (`known: false`, `????` in the text, listed in `unknown`) are not counted: the house may name a plant that `library/plants` lacks. Do not invent its dates; say that the library has no record (docs/garden-plants.md says how to add one).
- **Not planted yet** (`planned: true` on a row): every thing of it is in a planned part or has a `planted` date after today. It counts in the sums.
- JSON gaps: `{bed, name, kind: bloom|interest|winter, from, to, thirds, text}`; peaks: `{bed, name, kind: together|span, from, to, thirds, plants: [id], of, gap: {from, to}|null, text}` (`plants`: those that peak; `of`: how many flower at all; `gap`: the longest without bloom). `calendar --json` has `gaps` and `peaks` on each bed and, for the whole garden, at the top; `gaps --json` is `{version, reference, gaps, peaks, unknown}` with all of them in one list each. `bed: null` is the whole garden.
- JSON rows: `{plant, known, names, type, count, cultivars, planned, strip, bloom|foliage|autumn|berries|winter: {periods, colours, what, guessed}, things}`; thirds are written `may-3`. Exit 4: no such bed.
Code: `src/core/garden-calendar.ts` (`gardenCalendar`, pure). The editor shows the same as **Studies ▸ Garden year**.
Say which plant something is with `hs edit` (docs/format.md, Which plant it is); it never changes how the thing is drawn, and null clears a key:
```
[{"op":"item.set","id":"site:bush:bush-3","plant":"syringa-vulgaris","cultivar":"Mme Lemoine","planted":2019},
 {"op":"feature.set","feature":"Back hedge","plant":"fagus-sylvatica"},
 {"op":"feature.set","feature":"Long bed","plants":[{"plant":"salvia-nemorosa","count":7},{"plant":"hosta-sieboldiana"}]},
 {"op":"planting.set","id":"planting-1","plant":"molinia-caerulea"}]
```
`plants` is the bed's whole list: read it first (`hs inspect house.yaml --id "<bed uid>" --fields plants`) and send it back with your change. `inspect` lists drawn things and plantings only with `--kind feature`, `--kind planting` or `--id`. Never guess a plant from its drawn shape: ask the owner, or say that it is a guess.

## What to do in the garden (`garden tasks`, `done`, `observe`, #1016)
`hs garden tasks house.yaml [--from DATE] [--to DATE] [--today DATE] [--bed NAME|ID] [--year [YYYY]] [--json]`: read-only. What to prune, feed, divide, water and protect, for each thing whose `plant` is in the library: four weeks from today and what was missed in the last four, by week, or with `--year` month by month. A pruning task has its good time, the time to avoid and why, how much and how. `[guessed: ...]` names what nobody found in a source: say so when you pass the advice on. The same task on the same plant in one bed is one line with a count. Times are for growing zone 3 and are not moved to the garden's own zone; the output says so.
JSON v1: `{version, from, to, today, reference_zone, zone, cautions, tasks, unknown, no_plant}`; a task has `ref, task, plant, names, things, bed, count, from, to, windows, state, avoid, avoid_reason, avoid_now, amount, how, instruction, notes, certainty, guessed` and `group` (or `month` with `--year`). `state`: `overdue`, `due`, `upcoming`, `passed` (cannot be caught up, such as watering), `done`, `skipped`, `not-this-year` (`why_not` says why). `unknown` lists plants the library does not have.
`hs garden done house.yaml <ref> [--date DATE] [--note TEXT] [--skip] [--dry-run]` notes a task as done, or skipped for that year. A ref is `<id>:<task>:<year>` (`.2`: the second time that year), or `<bed id>/<plant>:<task>:<year>` for a plant in a bed, and is the same from run to run.
`hs garden observe house.yaml <thing|plant> <what> [--date DATE] [--note TEXT] [--dry-run]` notes something seen (`bloom_start`, `harvest`, `lost` ...); a plant in a bed's list is `<bed>/<plant>`. Only note what the owner says was done or seen.
Both write the private `<house>.garden.yaml` only (docs/format.md, The garden journal), never the house file. Exit codes: 0 done, 1 wrong usage or no such task, 2 a file cannot be read. Code: `src/core/garden-tasks.ts` (rules, with their source), `src/core/garden-journal.ts`.

## The kitchen garden (`garden kitchen`, `garden sow`, #1017)
`hs garden kitchen house.yaml [--year YYYY] [--bed NAME|ID] [--json]`: read-only. Per vegetable bed (a drawn bed with a crop in its `plants`) and crop: the days to sow indoors, sow outdoors, plant out and harvest, when to sow again, depth and distances, frost, and crop rotation. `hs garden sow [--date DATE] [--json]`: what of the library can be sown or planted out that day, and what comes next; takes no house.
- **Which year.** A crop that is sown every year has one row per year in the bed: `{plant: pisum-sativum, planted: 2027}`. Add next year's row and keep the old ones: they are the bed's history, and rotation is worked out from them. Without `planted` it counts as sown there every year and not in rotation (`undated`). Garlic is `planted` the autumn before its harvest. Rhubarb, strawberries and berry bushes have one row with the year they were planted.
- **Rotation**: `warnings` when a group (`legume`, `hungry`, `root`, `potato`) comes back within four years; `next` is the group that fits (`fits: false`: every group was there too lately).
- Dates are for growing zone 3 and are not moved; `guessed` steps rest on hobby calendars or nobody: say so. `frost` is a caution, not a date. Exit codes: 0, 1 wrong usage, 2 a file cannot be read, 4 no such vegetable bed.
- The same sowing, planting and harvest times are tasks in `garden tasks`, and `garden done` works on them. A crop sown in rounds is one task: note it done after the last round. Where a crop can be started indoors or outdoors, noting one as done closes the other.
Code: `src/core/garden-kitchen.ts`, `src/core/garden-crops.ts` (a record's steps, shared with the tasks).

## Bloom periods against what was seen (`garden check-plants`, #1022)
`hs garden check-plants [--json]`: read-only, takes no house. Compares each plant record's bloom in `library/plants` with the days the species was reported in flower in Sweden at 58.5-60.5°N (`library/plants-observed/flowering.json`, 10th to 90th percentile) and lists those more than one third of a month apart, with both values and the number of records. The reports are days of sightings of mostly wild plants, a little after the real start and with long late tails: a difference is a question for the owner, never a reason to change a record or a certainty mark yourself. See docs/garden-observed.md.

## Schedules (`schedule`, #408)
`hs schedule house.yaml [rooms|finishes|openings|items|areas|all] [--csv out.csv] [--html out.html] [--json]`: read-only tables from the model. `rooms`: floor, area, perimeter, ceiling height, floor finish, wall finishes, and ceiling finishes when a room has one. `finishes`: per material, floor m² and wall m² (faces looking into a room, net of openings; bands count as their own material) with the rooms. `openings`: id, type, style, width × height, sill, wall, the rooms on each side, swing and the room a door opens into. `items`: counts per type and model with rooms. `areas` (#882): per building living, secondary, footprint and gross area after SS 21054, an estimate; a room's `counts_as` (`room.set`) moves it between the sums (docs/format.md, Area totals). Values carry their certainty mark (✓ confirmed, ~ guessed; a total or a sum takes the weakest of its parts); in CSV the marks are in a closing `marks` column. `--html` writes one printable A4 page with totals, the house name and date; `--csv` one file (a `schedule` column when several). With neither, text tables. Code: src/core/schedules.ts (pure), src/cli/schedule.ts. A "Schedules" menu entry in the editor can call `schedules(raw, house)` then `toHtml(list, house.name, date)` and open the result.

## Viewer styles (#259)

The viewer draws the house in a style without changing it: `viewer.setStyle('white' | 'clay' | 'xray' | 'exploded' | 'material')`, `viewer.getStyle()` (viewer 1.6; see docs/viewer-contract.md). The pure style table is `src/viewer/styles.ts`; `bun run test:styles` checks that every style switches back to the original materials and positions. No CLI or URL option yet (`?style=` for shots is remaining scope); the editor's Live-mode UI for styles is not built yet.

## A real house and plot: the skills (#927)

Five skills hold the order of work, the checks and the known traps for modelling a real house from map data, flight
images, photos and height data. They live in `.agents/skills/<name>/SKILL.md`; `.claude/skills` is a link to the same
folder, so there is one copy. Each has its longer matter in `references/`, read only when needed.

| Skill | When |
| --- | --- |
| `house-project-start` | a new project from an address: what data there is, what to ask the owner, placing, outlines, heights, the first check |
| `house-from-photos` | the house's outside from pictures: a written reading per side, then a picture from each photo's camera place beside the photo (`scripts/compare-page.ts` makes the page) |
| `plot-surroundings` | water and land, neighbours as blocks, hedges, trees, decks and ground cover, before any final picture |
| `furnish-and-style-rooms` | new styles, layouts and colours that look like real homes: what goes in each room, the small things, common faults |
| `house-proposals-and-renders` | ideas as alternatives and planned parts, before and after, pictures, a film, a page to send |

The two sections below remain the reference for a house drawn from a floor plan and for single photo matches.

## Starting from a plan (#396; legacy skill "from a plan")

For a house that is not modelled yet, from a floor plan (one image per floor; from a PDF, the editor's Underlay tool makes the PNG, or export the page yourself) and a few real
measurements. Ask for: which floor each page is and where north is; one or two real lengths per floor (the outside
length, a room's stated size: estate agents' plans are often not to scale); floor-to-floor and ceiling heights, a
basement, the roof type.

1. **Start** with `hs new Name.hstudio --template empty` (the other templates have placeholder rooms to replace).
2. **Scale.** Measure a known length on the image in pixels; metres per pixel = real ÷ pixels. Check a second length;
   more than 3 % apart means a distorted plan: ask for another measurement. Put the image in the project as
   `assets/references/plan.png` and set it per floor with `underlay.set {floor, image, width, at, rot, locked: true}`:
   `width` = image pixels wide × metres per pixel; `at` is where the picture's **centre** lands. With the house's outer
   south-west corner at pixel (px, py) of a W × H image and `mpp` metres per pixel:
   `at` = [(W/2 − px) × mpp, (py − H/2) × mpp].
3. **Axes.** x east, y north, (0, 0) at the outer south-west corner, so an outer wall's centre line lies half its
   thickness in. A plan whose top is not north: use `rot`. See what each printed number spans (outer faces, centre
   lines or inside a room) before using it: walls are stored as centre lines.
4. **Walls, openings, rooms.** On a clean, square PNG plan: `hs capture <house> trace` lists what it sees,
   `trace --write` saves that as the alternative `trace-<floor>`, `hs capture <house> adopt --alt trace-<floor>` puts it
   in. Walls with the outside on one side are marked outer; the list names those that may be but are left unmarked, and why.
   Then correct, in one edit batch: `wall.set {outer: true}` on those of them that are outer walls;
   opening widths against the numbers on the plan (a traced size is a reading, never rounded: 0.997 is probably 1.0; on a
   clean plan within 1 cm, on a coarse or blurred one, or where no door swing is drawn, up to 3 cm narrow); `door {hinge, opens}` where
   the list said `hinge and side not read` or the swing is wrong. Else draw by hand: `wall.add` (outer walls first, with
   `outer: true`, corners sharing points), inner walls, `opening.add` (offset from the wall's start). Then rooms
   (`room.add` with `from_click`), stairs (`stair.add`, or `recipe run stairs`), and only the big furniture the plan shows.
5. **Certainty.** A drawing is not a measurement: what you scaled or read off it is a guess, printed numbers too.
   `trace` marks lengths and widths; add the rest with `{"op":"guess","id":…,"quantities":"all"}` in an edit batch
   (`guess <house> <id> all` for one), so the owner's measurements later replace it (`certainty` shows what to measure
   next; `measure start` guides it on site).
6. **Check** with `check --strict`, `preview --view plan --floor F --out p.png` beside the plan image, and `health`.
   List what you guessed (door swings, sills, heights, furniture) and what you could not know (ceiling height, roof).

## Matching photos (#396; legacy skill "from photos")

When the owner shares photos of the house, the garden or rooms.

- Make small copies (about 1024 px) and look at those. Write one line per photo in a notes file beside the house
  (which side or room, what it shows) so a photo is not opened twice.
- **Façade and colours:** wall materials (`paint`, `wall.set`), library materials with the owner's colour
  (`material.add` with `like`); `materials --search` lists the catalogue.
- **Lean-to:** `roof.set {continues: true}` (or the main roof's name) on a shed roof against a sloping roof's eaves side: pitch and eaves follow that roof, no numbers to work out (#858).
- **Chimney:** one that goes through the house is `chimney.add` on the floor where it starts, with `chimney.opening.add` for
  each fireplace; not a block per floor and a `chimney` on the roof. Leave an older house's parts alone unless asked
  (`chimney.from` joins them). `inspect --kind chimney --fields id,type,at,size,material,dims` lists them and their openings.
- **Parapet:** `roof.set {parapet: {height: 0.5, cap: roof_metal}}` on a flat roof: the outer walls go up round it in the overhang's place; `true` takes the usual 0.4 m, `null` gives the overhang back (#881).
- **Roof:** `roof.set` type, pitch (rise ÷ half the gable's width), overhang, material; dormers, roof windows, the
  chimney, solar panels (`solar.add {roof, rows, columns}` finds the sunny slope and a place that fits; count the rows and
  columns in the photo). **Windows and doors:** count them per wall from outside; sill and head from brick courses (about 7.5 cm).
- **Garden:** `feature.add` (paving, deck, lawn, beds, paths), `planting.add`, fences and gates, positions estimated
  from the house's own size in the photo.
- **Compare:** `preview --camera x,y,z --target x,y,z --fov N --out out.png` from where the photo was taken, `preview --view elevation --wall ID --side s` for
  one façade. Say what still differs and what you guessed; never add objects the photos do not show.

## Wishes left in the viewer: `notes` (#396)

People leave wishes on an element in the viewer ("the door is black with a glass strip"). Without Home Assistant they
are in the register (`items.<element>.requests`), numbered r1, r2 …; with it, in the to-do list the card's `notes`
option names, numbered 1, 2 … as the pins, the first description line carrying `el= obj= floor= room= at=`.

```
hs notes list --register register.json [--todo todo.house_model] [--json]
hs notes list --register house.yaml --shots wish-pictures           # and a picture of each place: r1.png, r2.png …
hs notes done r2 "Façade set to brick" --register register.json     # reply "Agent: …" and close
hs notes ask 1 "Which side is the glass strip?" --todo todo.house_model   # reply, left open for the owner
```

`--shots DIR` (needs Chrome) draws each open register wish where it points, as the card shows it: its own spot, else
the thing it is about, else the whole house (`shows` in `--json`: `spot`, `thing`, `house`; `picture` is the file). A
register wish keeps no camera, so it is seen from the card's usual direction. The states are made up (`--states FILE`,
as for `preview`). With a bare register file name the house with `--house`. The pictures are private like the register
(only you can read them) and never replace a file: use a new folder, in a project under `private/`. Notes in a
to-do list get no picture.

The editor shows the register's wishes too (**House tab ▸ Wishes…**, a drawer of its own, apart from the developer's Tasks), for a house its development server
serves and for a house opened as a folder (**Open house folder…**, a project folder or a plain one): show the
thing on the plan, reply, tick off, undo, and add one for the selected room, door, window or piece of furniture. It
reads the first that exists of `private/register.json` (a project folder), `register.json` beside the house and
`out/register.json`; a new one is `private/register.json` in a project folder, else `register.json`.
`--register` takes that house file or folder as well as the file. The register is private: no export, share, archive
(without `--private`) or served folder includes it. A wish added in the editor for furniture, a lamp or a device is
filed under the item's uid; for rooms, doors and windows under the twin's element id, as the card does. Every writer
reads the file again just before it writes and makes its one change in what it finds then. In an opened folder the
browser does the writing: it cannot set a file's permissions, so check them if others use the computer. A single
opened file, a new house and the online demo have nowhere to keep wishes: the drawer says so and offers **Open house
folder…** and **Save as project…**.

The same list shows the open items of one Home Assistant to-do list, marked **From Home Assistant** and placed by
their first description line. Pick the list under the wishes; the choice is kept on this computer with the Home
Assistant settings, per house, never in the house file. Only a house the server serves has this list. It is read only (`todo.get_items` for that list and no other
service): answer and tick off those in Home Assistant, or with `notes --todo`. Home Assistant is asked only while the
Wishes drawer is open.

Find the element with `inspect` and change the house as usual; `done` only after the change is written. Home
Assistant is reached for `todo.get_items` and `todo.update_item` only (HA_URL/HA_TOKEN or the editor's settings).
Code: `src/core/notes.ts`, `src/core/wish-targets.ts` (pure), `src/io/register-file.ts`, `src/io/wish-list.ts`, `src/ha/todo.ts`, `src/cli/notes.ts`,
`src/app/wishes-panel.ts`, `wishes-store.ts` and `wishes-api.ts`.

## What the card shows about a part: `card-info` (#396)

Tap a door, a window, a floor or a zone in the Home Assistant card and it shows the properties and links kept in the
register (`items.<id>.props`, `items.<id>.links`). The editor's **Properties, links & notes** are something else: they
are written in the house file (`info`) and the card does not read them.

```
hs card-info list [<id>] --register <house or register.json> [--json]
hs card-info set door:front-door "Maker=Acme" --link "Manual=https://example.org/m" --register … [--dry-run]
hs card-info remove door:front-door --prop Maker --link Manual --register … [--dry-run]
```

`<id>` is the element's id as in twin.json; given a house, a new id must be one of its doors, windows or floors (an id
the register already has, or a zone's, is taken as it is). Sizes, notes, layers, zones and wishes are kept untouched.
The register the card reads in Home Assistant is `<config>/home_studio/register.json`: a house's own
`private/register.json` is not sent there. Zones (`zones`, areas of a floor the card can tap) have no command: nothing
but hand editing ever made them; for a part of a floor with layers of its own use `buildup_zones` in the house file.
Code: `src/core/card-info.ts`, `src/cli/card-info.ts`.
