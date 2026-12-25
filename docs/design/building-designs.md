# Several designs for one building (#607)

Status: design note only. Nothing is built yet. Slices 1–3 can start now. Slice 4 waits for #602 (`building.import`).

The owner is still deciding what to build on the plot. Each detached building needs a few designs side by side
before one is chosen, and the main house and the other buildings must stay as they are. Today the only way to do
this is one whole house file per combination.

## What exists

- **Alternatives** (`src/core/alternatives.ts`, `src/cli/alt.ts`, #260/#388). An alternative is a change set against
  one base revision, kept in `alts/<name>.yaml` and never in the house file. It is either `ops` replayed on the base
  or a full `text` snapshot. `mergeAlt` does a three-way merge per *element*: walls, openings, rooms and items are
  keyed `<floor id>/<list>/<id>`, a floor's own keys are `<floor id>/floor`, each item of a site list is
  `@site/<list>/<id>`, and every other top-level key is one element, `top/<key>`. `idsOf` (#606) matches items
  by key, then id, then uid, then a unique `name`, and only then by place in the list. `adopt` writes the result
  into the house, keeps the old house as the alternative `original-<date>`, and refuses on a conflict.
  `renovation-logic.ts` already shows "the house with this alternative taken onto it" without writing anything.
- **Buildings** (#122, #603). A detached building is the set of floors with `building: <name>`. Its roofs sit on
  the roof level with `floor:` set to one of those floors. An optional `buildings: [{name, at, rot}]` entry places
  the building on the site. `building.move/copy/turn` (#601) is done.
- **Compare** (`src/core/compare-alts.ts`). `metricsOf` sums over every floor and lists every room of the whole
  house.

## Decisions

1. **A design is an alternative scoped to one building.** It is the existing alternative file with one new key,
   `building: <name>`. Its changes may touch only that building: elements under its floors' ids, roofs on the roof
   level whose `floor` is one of its floors, and its own `buildings:` entry. `alt create --building` checks this
   and refuses with a list of anything outside the building. No new storage and no new merge code are needed.
   Because designs of different buildings touch disjoint elements, any combination of them merges without
   conflicts. Unchosen designs stay in `alts/` until they are deleted.
2. **Split `buildings:` per entry.** Today `buildings:` is a single `top/buildings` element, so two designs that each
   move their own building would conflict. Key each entry as `@buildings/<name>`, in the same way as the site
   lists (#606). This has to be done first.
3. **Showing a design on the plot does not adopt it.** Each building has one *shown* design (by default its present
   state). The editor builds the house it draws as `current house + mergeAlt(shown design)` for each building in
   turn, in memory, the same way the renovation view does. The shown choice is view state, saved with the editor's
   view settings. It never goes into the house file, the twin export or the HA dashboard, because the twin shows
   only what is real.
4. **Choose = adopt, and the present state is kept.** Choosing a design adopts it, which is one undo step. Before
   it does, the building's present state is saved as a design `<building>-before-<date>` (instead of a whole-house
   `original-<date>`), so the owner can switch back later. Undo takes the house file back. The kept design stays,
   which does no harm.
5. **New ids in a design are tied to the building.** Two designs of different buildings made from the same base
   could each mint the same new room key or roof name. New ids in a scoped design get the building's slug as a
   prefix. As a safeguard, putting designs together checks for clashes and names any it finds, and draws nothing
   wrong.

## New design

All three ways make an ops-based design, so the design rebases when the base changes:

- **Copy of the present:** an empty change set that the owner then edits (`alt create --building X`).
- **From a template:** `building.delete X` followed by `building.import {template, params, name: X, at, rot}`.
- **Empty box of a size:** `building.delete X` followed by `building.add {building: X, rect, height}` (exists today).

`building.import` is shared with #602, and #607 only uses its interface:
`building.import {template | file, params?, name, at, rot?, keep_entities?: false, id_prefix?}`. It brings the
floors, roofs on them, and the materials, components and models they use. `at` is the middle of the footprint in
site metres; `rot` goes into the `buildings:` entry (#603), never into the walls. It is one undo step and returns
`{floors, roofs, ids, dropped}`:
- `ids` maps old id to new id. Ids are renamed only where they clash; with `id_prefix` (used by decision 5) every
  new id gets the prefix.
- `dropped` names what was left out: the source's site, map position and HA entities, and materials that already
  exist here with other values. The CLI and the editor show the same list.

When `at` is left out, the building goes where the replaced one was (the middle of its footprint).

## Linked buildings (#641)

A building can also be edited on its own, in a house file of its own, and placed in the whole-site design with
`building.import {file, text}` (`home-studio building import site.yaml parts/cottage.yaml --name Cottage`). The placed
copy keeps a link on its entry: `buildings: [{name, source: {file, building, hash, ids, copy_hash}}]`, with `file`
relative to the site's house file (absolute and home paths are refused).

- **Refresh, not live.** The copy is ordinary floors in the site file; the site file still loads, builds and
  publishes alone. `building.refresh {building, text}` (`home-studio building refresh`, or "Update from file…" on the
  building when the editor can read the file and its hash differs) re-imports it where it stands now, with the same
  ids for the same elements (`ids`), as one undo step.
- **What wins.** Confirmed measurements in the copy win and are listed as `conflicts`. Home Assistant bindings on
  the copy are twin data and always stay. Other edits made in the copy are replaced by the file: `overwritten` names
  them when they can be told apart; `copy_hash` (a fingerprint the same after a move or turn) says when the copy is
  untouched, so most refreshes need no warning.
- **Private.** The link names a path on the owner's computer, so archives for others leave it out and say so.
- **With designs.** A design of a linked building is an alternative like any other; a refresh is one more change to
  the house. Refreshing while a design of that building is shown is an open question.

## Compare per building

`alt compare --building X a b` and the Designs panel show only that building's floors and rooms, by filtering
`metricsOf` to those floors. Each design also gets these figures:

- floor area (rooms) and gross area (outer walls);
- footprint: outer walls, plus eaves when `count_eaves` is set (as for setbacks);
- height: the ridge's highest point above the ground under the footprint (`geom/settle.ts`), and eaves height;
- the shortest distance to each other building *as shown*, and to each plot edge against its setback
  (`geom/setbacks.ts`).

**Limits** are written by the owner, never built in. They sit on the plot as rules over a group of buildings and
are met when any one *option* is met. For example: "either up to two buildings of at most A m² each, or one
building of at most B m²", plus a maximum ridge height and a minimum distance.

```yaml
site:
  limits:
    - name: Outbuildings
      buildings: [Cottage 1, Cottage 2]
      options:
        - {count: 2, footprint_each: A}
        - {count: 1, footprint_each: B}
      height_max: H        # ridge above ground
      distance_min: D      # to other buildings
```

Each limit shows met or not met for the current *combination*, since a limit can only be judged over all its
buildings. `check` reads the same limits against the house file.

## Dependencies

- #606 (roofs matched by name): done, in 12088bd2. Without it, adopting one building's design blocked another's.
- #601 (move, copy, turn): done. Its known gap matters here: saved alternatives are not rewritten on a move. With
  decision 2 a design that does not change the building's entry follows a move, and one that does change it
  conflicts, which is shown, not drawn wrong.
- #602 (add from template or file): waiting on the owner. Only slice 4 needs it.

## Open questions for the owner

1. Height above *which* ground: the lowest point under the footprint, the average, or a level the owner writes?
2. Should editing while a design is shown add the edit to that design? The proposal is yes, with the main house
   and other buildings locked while it is shown. The other choice is that shown designs are read-only until
   "Edit this design".
3. Should a design also be able to move the building (its `at`/`rot`)? The proposal is yes, since place is often
   the point of a design.
4. Should limits live in the house file (`site.limits`) or in the project's planning notes?

## Slices

1. **Core.** The `building` key and the scope check, `@buildings/<name>` elements, id prefixes, and composing the
   shown designs (pure). CLI: `alt create|list|compare --building`, `alt show <name>...` writing the combined house
   to stdout. Acceptance: two cottages with two designs each, all four combinations composed with no conflict, one
   design adopted for each, the main house's elements byte for byte unchanged, and undo back to before.
2. **Compare per building.** Filtered metrics, footprint, height, distances, and `site.limits` with `check`.
3. **Editor.** "Designs" on a building in the Site level: a list with a shown marker, switching what is shown,
   compare, Choose (one undo step), and New as a copy or an empty box. Acceptance: the same four combinations seen
   on the plot.
4. **From a template or file**, once `building.import` (#602) lands.
