# Home styles (#975)

A home style is a ready-made set of colours, materials and furniture for a whole house, made to be applied to a house
(#976) and later chosen in the editor (#978). It is data, not code: one JSON file per style in `library/styles/`,
read only when a style is asked for, so nothing of it is part of the editor's first visit.

The starting styles were worked out from a study of pictures of about 45 ordinary lived-in homes in Sweden, Norway,
Denmark and Finland (December 2026; see the skill `furnish-and-style-rooms`). No picture, address or listing is kept.
They are mostly calm, with a few bolder ones to compare with:

| id | name | what it is |
| --- | --- | --- |
| `white-oak` | White and oak | white throughout, light oak floor, white kitchen with an oak worktop, thin curtains |
| `warm-grey-framed` | Warm grey with a framed kitchen | warm grey-beige whole rooms, framed grey kitchen, dark worktop, black details |
| `sage-sixties` | Sage green sixties | sage living room and bedroom, herringbone, walnut and brass, a rust sofa |
| `white-oak-kitchen` | White with an oak kitchen | bright white, wide pale oak, oak kitchen, light stone, mostly bare windows |
| `deep-green-cognac` | Deep green and cognac | one deep green room, smoked oak herringbone, cognac sofa, walnut and brass |
| `family-blue-kitchen` | Family home with a blue kitchen | white, hard-wearing oak, muted blue kitchen, big corner sofa, warm children's rooms |
| `light-grey-birch` | Light grey and birch | light grey and white, birch, white kitchen, roller blinds, muted blue textiles |
| `greige-linen` | Greige and linen | greige whole rooms, linen to the floor, light oak, greige kitchen, brass |
| `country-pine` | Country pine | cream walls, pine floor, grey-green framed kitchen, black iron, checked cotton |
| `blue-grey-calm` | Calm blue-grey | blue-grey living room and bedroom, mid oak, a dark blue armchair, steel |
| `terracotta-warm` | Warm terracotta | one muted terracotta room, oak and rattan, olive and ochre, brass |
| `black-white-oak` | Black, white and oak | white walls, black kitchen with an oak worktop, black details, grey sofa |

## The file

```json
{
  "format": "home-studio-style/1",
  "id": "white-oak",
  "name": "White and oak",
  "names": {"sv": "Vitt och ek"},
  "description": "…",
  "household": "A couple, sometimes with a small child",
  "rooms": {
    "default": {"walls": {"color": "#f2f0eb", "name": "Warm white"}, "ceiling": …, "trim": …, "floor": {"color": "#c8a97e", "name": "Light oak boards", "like": "wood_floor"}},
    "bathroom": {"walls": {"color": "#f4f3ef", "like": "wall_tiles"}, "floor": …}
  },
  "kitchen": {"fronts": …, "worktop": …, "handles": "steel", "splashback": …},
  "textiles": {"sofa": …, "armchair": …, "cushions": [… two or three …], "throw": …, "rug": …, "curtains": …, "blinds": …, "bedding": [ … ]},
  "metal": "steel",
  "woods": [{"color": "#c8a97e", "name": "Light oak", "like": "oak"}],
  "windows": {"default": "curtain", "kitchen": "roller", "bathroom": "pleated", "utility": "none"},
  "lamps": {"ceiling": "lamp-ceiling-round", "pendant": "lamp-pendant-dome", "dining": "lamp-pendant-dining", "floor": "lamp-floor-tripod", "table": "lamp-table-shade", "window": "lamp-window-dome"},
  "models": {"sofa": "sofa-corner", "armchair": "armchair-wing", "dining_table": "dining-table-6", "dining_chair": "chair-spindle", …}
}
```

| Field | Meaning |
| --- | --- |
| `format` | `home-studio-style/1`. |
| `id` | Lowercase letters, digits and single hyphens; the file is `<id>.json`. |
| `name`, `names` | The name, and names by language (`{"sv": …}`). |
| `description`, `descriptions` | A few lines on the look, and the same by language (`{"sv": …}`; the editor shows the reader's). |
| `description`, `household` | What it is, and who it was worked out for, in one line. |
| `rooms` | Surfaces by room kind: `walls`, `ceiling`, `trim`, `floor`. `default` is required and gives all four; a kind gives only what differs. Kinds: `living`, `kitchen`, `dining`, `bedroom`, `child`, `bathroom`, `hall`, `office`, `utility`. There is no accent wall: a room's walls are one colour. |
| `kitchen` | `fronts` and `worktop` (required), `handles`, `splashback`. |
| `textiles` | `sofa`, `armchair`, `throw`, `rug`, `curtains`, `blinds`, and lists `cushions` (two or three colours; others are a warning) and `bedding`. |
| `metal` | The one metal for handles, rods and lamps. |
| `woods` | One or two wood tones for furniture. |
| `windows` | The covering by room kind (`default` for the rest): `curtain`, `roller`, `pleated`, `venetian`, `shutter` or `none`. |
| `lamps` | Library model ids for `ceiling`, `pendant`, `dining`, `floor`, `table`, `window`, `wall`. |
| `models` | Library model ids for `sofa`, `armchair`, `coffee_table`, `side_table`, `tv_bench`, `bookcase`, `dining_table`, `dining_chair`, `bed`, `bedside`, `chest`, `wardrobe`, `desk`, `desk_chair`, `hall_bench`, `coat_rack`, `mirror`, `rug`, `plant`, `pictures`. Every id must be in `library/models`. |

A **material** is either a builder library id (`oak`, `herringbone`, `steel` …, as `home-studio library` lists them) or
a swatch `{color, name?, names?, like?, paint?, rough?, metal?}`: `color` is `#rrggbb` and is what renders, `like` a
library material whose pattern it takes (`wood_floor`, `wall_tiles` …), and `paint` an optional
`{vendor, code, name?, ncs?}` label as in a house's materials (docs/paint-palettes.md). The starting styles carry no
paint codes: a maker's code is added only when it has been read from the maker's own page, a few at a time.

## Applying a style (#976)

```
home-studio style list | show <style>
home-studio style apply <house.yaml> <style> [--rooms KEY,KEY] [--keep ID,ID] [--write --expect REV | --alt "Name"] [--json]
```

`apply` recolours what the house has and nothing else: nothing moves, nothing is added but window coverings and the
style's materials, nothing is removed. It is a dry run unless `--write --expect REV`; the changes are one edit batch, so
one undo step. `--alt "Name"` saves them as a look alternative (`alt create --look`) and leaves the house's look as it is
until the alternative is adopted.

- **Rooms:** each room's floor and ceiling, and the walls looking into it, take its kind's surfaces. A face that looks
  into one room gets one colour; a face that looks into rooms of different colours is painted room by room, segment by
  segment between wall junctions, as `wall.paint` does it. Bands such as tiles behind a worktop stay, with the style's
  colour under them. There is never an accent wall.
- **Trim** (skirting, casings, linings) is one material of the whole house, `trim`: set from `rooms.default.trim`, and
  left alone with `--rooms`.
- **Kitchen:** a run of `kitchen_unit`s gets `kitchen.style` (fronts, worktop, handles); a `type: kitchen` its fronts
  and worktop.
- **Furniture:** sofas and armchairs their textiles, rugs the rug, beds the bedding and the first wood, tables, chairs,
  desks, sideboards and bookcases the first wood and the metal, loose cushions the cushion colours in turn. Screens,
  appliances, sanitary ware, radiators, plants, door mats, devices and lamps are left as they are, as are components
  (their colours are the component's).
- **Windows:** a window gets the covering of the room it looks into, in the curtain or blind material. `none` leaves
  bare windows bare and keeps a covering that is there (nothing is removed).
- **Kept, and named in the reply:** furniture marked `confirmed:`, coverings linked to Home Assistant, outdoor shades and
  shutters (`side: out`, or a shutter with no side), and every id in `--keep` (an item's id, a wall's id or
  `floor.walls[i]`, an opening's, a room as `floor/key`). `confirmed:` keeps the look of furniture only: on a wall or a
  window it is about measurements, and the style paints them all the same (use `--keep` for those).
- **A kept room** keeps all that is in it: floor, ceiling, walls, windows and furniture. A wall face it shares with
  another room is painted on that room's part only, and the reply says so.
- **A kitchen run** is styled as one (`kitchen.style`): when one of its cabinets is kept or confirmed, stands in a kept room
  or outside the rooms given, the whole run stays, and the reply says which cabinet kept it.
- **Twice:** the style's materials get ids from the style and their names (`white_oak_warm_white`), so applying the
  same style again finds everything in place and changes nothing.

Code: `src/core/style-apply.ts` (`planStyle`, pure: a raw house and `normalize(raw)` in, ops out) and `src/cli/style.ts`.

## Furnishing a room (#977)

```
home-studio style furnish <house.yaml> <style> --room KEY [--kind K] [--replace] [--keep ID,ID] [--look] [--layout N]
                          [--write --expect REV | --alt "Name"] [--json]
```

Up to five different layouts for one room (four by default), each with the style's own furniture, lamps, textiles and colours. A dry run
lists them; `--layout N` with `--write --expect REV` makes one as a single edit batch, and with `--alt "Name"` keeps it
as an alternative. The same house, room and style give the same layouts every time.

- **Kinds:** `living`, `dining`, `bedroom`, `child`, `office`, `hall`, told from the room's name and then from what stands
  in it, or given with `--kind`. A living room that is also the kitchen or dining room gets a dining table too. Kitchens
  are built, not furnished (see the kitchen builder), and terraces, bathrooms and storage are left out: they are asked
  for by name and refused with the reason.
- **What stays:** TV and fireplace, kitchens and other built-in things, plumbing, everything linked to Home Assistant, things marked
  `confirmed:`, things under a rule, every id in `--keep`, whatever carries one of those, and pieces the planner has
  nothing to put in place of (a piano, an aquarium). The layout turns to them. **All other furniture stays too** and only what is missing is added, unless `--replace` is given.
- **Order:** the main pieces (a TV bench and sofa, a table, a bed, a desk, a bench under coats), then the rug, lamps, storage,
  pictures and plants, and last cushions, a throw, books and small plants. Curtains go up only on bare windows. A ceiling
  lamp is added where the room has none. `--look` also applies the style to the room, as `style apply --rooms` does.
- **Checks:** every layout is staged on the house and must pass what Check the house looks at: overlaps, walls, door swings
  and ways through, blocked windows, room to pull out a chair, appliance doors. A way 0.8 m wide stays between the doors and up to the main pieces;
  where the room is narrower already, no worse than it was. A piece that finds no place is left out and listed, with
  `room` (nowhere it fits) or `way` (only where it would shut a way).

Pots and lamps on window sills are not placed: the model does not say how deep a sill is, and the wall check counts what
stands in a window's reveal as inside the wall.

Code: `src/core/furnish/`: `site.ts` (the room: walls, windows, what must stay free, whether one can walk), `layout.ts`
(one layout under way, a style's models and colours), `rooms.ts` (how each kind is furnished), `plan.ts` (`planFurnish`: what stays,
the best of each way, staging and checking). Pure. `src/cli/furnish.ts` is the command.

In the editor: a style's card ▸ **Furnish a room…** opens the card of Suggest layouts with the room, what to furnish it
as, Replace the furniture that is there, and the style's colours. ‹ › or the arrow keys step through the layouts, each
drawn in the house (`Editor.hold`); **Use this layout** is one step of undo, **Keep as an alternative…** writes a design
alternative. `src/app/furnish-layouts.ts`, loaded with `import()` when it is opened; the search runs in the build worker.
In the published editor these two scripts are kept offline when first used, not at the first visit (`isLaterScript` in tools/site.ts).

## In the editor (#978)

House tab ▸ Alternatives and designs ▸ **Home styles** (a fold at its end, on a floor, at Roof and on the whole plot), or Search
("style", "stil", "hemstil"): a card for each style with its picture and colours (walls, floor, kitchen fronts,
worktop, sofa, cushions). **Put it on** the whole house or the chosen rooms. A card chosen shows, right under it, the
style's description, its main materials, how many changes it makes and what it leaves as it is (kept, marked
confirmed, linked to Home Assistant, outdoors, a kitchen run with one of those). **Preview** draws the house with it
until it is stopped (`Editor.hold`); nothing is in the house. **Apply** is one step of undo. **Keep as an
alternative…** writes an alternative of the look only beside the house (`newLook`, `keepLook`), which the house file
does not change. While an alternative is shown the House tab has no styles, and the command says why with a way back.

Nothing of it is in the first visit: the fold is `src/app/styles-fold.ts`; the cards and the code that puts a style on
are `src/app/styles-panel.ts`, loaded with `import()` when the fold is opened, and the styles come from
`library/styles/editor/index.json` (fetched then, kept for offline use among the library's later files).

The pictures: `bun tools/styles/pictures.ts` puts each style on the made-up room `tools/styles/room.yaml` (a living room
with a kitchen run along its back wall, the same for every style) and draws it with the editor's own renderer from one
camera in the room (`preview --camera`), 320 × 240 webp of about 5 kB each, into `library/styles/editor/`, and writes
the index with every style in it. A picture is drawn again only when the style's look (not its names and
descriptions), the room or the script changed; `--check` says whether the index is up to date (a test runs it).
A style may carry its description in other languages as `descriptions: {sv: …}`; the editor shows the reader's.

## Room kinds

`roomKindOf(room)` (src/core/home-style.ts) reads a room's name, key and Home Assistant area, in English or Swedish
(`Kök`, `Badrum`, `Sovrum 2`, `Kids' room`, `hallway`): the first kind that fits wins, so a "kids' bathroom" is a
bathroom and a "kitchen and dining" a kitchen. Anything else is `default`.

## Code

- `src/core/home-style.ts`: `parseStyle` (every error with its path, warnings apart), `missingModels`, `surfacesFor`,
  `coveringFor`, `roomKindOf`. Pure.
- `src/cli/styles.ts`: `readStyles` and `loadStyles` read `library/styles`, check the file name against the id and every
  model against `library/models`.
