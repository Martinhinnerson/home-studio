# The roof level (#368)

The owner's idea: "Roof should maybe be its own floor. This makes editing and building it more intuitive."

## How it was

Roofs lived in `site.roofs` (or the single `site.roof`), next to the garden. Each roof named the
floor it rests on (`floor`, default the house's top floor) and its eaves above it (`eave`, default the
floor's height or an attic's knee). Dormers, roof windows and the chimney are keys of a roof. In the
editor the Roof tool worked on the floor a roof rests on, so a roof was edited from inside the top
storey, drawn over its rooms; there was no place in the floor list that *was* the roof, and the file
kept the roof apart from the floors it covers.

## Decision

The roofs are a level of their own: the **roof level**, the last entry of `floors`, `kind: roof`.

```yaml
floors:
  - {id: ground, z: 0, walls: [...]}
  - {id: upper, z: 2.8, walls: [...]}
  - id: roof
    name: Roof
    kind: roof
    roofs:
      - {name: Main, type: gable, pitch: 35, dormers: [...], windows: [...], chimney: {at: [7.6, 5.4]}}
      - {name: Bay, floor: ground, type: shed, rect: [2, -1.2, 5, 0], eave: 2.45, low: s}
```

- It is the **roof plan**: every roof, seen from above, in one place. That is how a roof is drawn
  (and thought about) by people who build them, and it gives the editor one entry in the floor list
  for "the roof".
- It holds roofs only (`id`, `name`, `kind`, `roofs`): no `z`, walls or rooms. It **sits on the floor
  below automatically**: its level is the top of the house's top floor (z + height).
- A roof keeps its `floor` (what it rests on; default the house's top floor) and `eave`, so lower
  roofs (a bay, a lean-to, a porch canopy, a detached garage's roof with `floor: garage`) are on the
  roof plan too, and every roof builds exactly where it did. Dormers, roof windows, chimneys (and,
  later, solar panels) stay keys of their roof.
- One roof level, always last. That keeps the raw floor indexes equal to the normalized ones (much of
  the code relies on that) and makes "the roof" unambiguous. Detached buildings' roofs go on the same
  level; a per-building roof level can come later if the floor list wants it.

Rejected: a top-level `roof:` section (not a floor, so not in the floor list, and a third place for
roofs); one roof level per floor a roof rests on (more levels, and the bay roof would hide on the
ground floor again); roofs as keys of the floor they rest on (the same problem as before, spread out).

## The model

- `normalize` takes the roof level out of `house.floors` (it has no walls; every builder stays as it
  was) and reads its roofs as `house.site.roofs`, in order, each with `src` `"<level id>.roofs[i]"`.
- `house.roofLevel = {id, name, z, on, src}` describes it for the editor: `z` the top of the house's
  top floor, `on` that floor's id, `src` `"floors[k]"`. An old file with roofs gets one too, with
  `src: null` (not written yet; id `roof`).
- Schema: a floor takes `kind: roof` and `roofs`; a floor needs `z` unless it is the roof level.

## Commands

`roof.add/set/delete`, `dormer.*`, `roof_window.*` and `canopy.*` change the roofs where the file
keeps them: on its roof level, else in `site.roofs` (an older file, or one without a roof level yet).
A roof is named by its name, `"roof.roofs[i]"` or (still) `"site.roofs[i]"` (the same index: what the
editor and older batches send). On the roof level a roof added on the top floor leaves `floor` out,
and `roof.add` with `floor: <the level's id>` means "on its default floor". `floor.add` and
`building.add` insert under the roof level. Deleting the last roof leaves the level, empty.

`roof.add` does not make a roof level by itself yet: the editor reads `site.roofs` in a few places
(below), so a house the editor builds keeps the old place until it lists the roof level. Then the
switch is one step: new houses start with an empty roof level (`{id: roof, kind: roof}`), or
`roof.add` writes one when the file has no roofs.

## Migration

The old `site.roofs` and `site.roof` still load: they are read as the roof level (an old file's roof
`src` stays `site.roofs[i]`, since that is where it is in the file). `home-studio migrate <house.yaml>
[--write]` moves them onto a roof level at the end of `floors` (the rest of the file keeps its layout
and comments; a comment inside the old roofs list goes); `convert` (from ha-home-studio) writes the roof
level. A file with both a roof level and `site.roofs` is an error naming the fix. The repo's examples
keep `site.roof` until the editor hooks below are in (migrating them is
`home-studio migrate examples/<name>/house.yaml --write`; checked: each builds the same objects and
triangles after it).

## For the editor (src/app, not changed here)

- Floor list: show `house.roofLevel` as the top entry ("Roof"), above the top floor, also when
  `src` is null (an old file; its first edit can run `migrate`, or keep `site.roofs`).
- Selecting the roof level: the plan view draws the roofs from above (outlines, ridges, hips, slopes'
  fall arrows, dormers, roof windows, chimneys) with the floor below faded; the floor below shows the
  roof outlines dashed. The 3D view shows the house whole with the roofs.
- The Roof tool works on the roof level (all roofs, not only those on the viewed floor: `roofsHere`
  filters by `info.floor === this.floorId`); its new roofs go on the top floor unless a lower floor is
  picked.
- Roof selection by `src`: `editor.ts` `selectionFrom` matches `/^site\.roofs?/`; it should also take
  `"<roofLevel.id>.roofs[i]"` (its path is `['floors', k, 'roofs', i]`, so `tool-roof.ts`
  `s.path[1] === 'roofs'` / `s.path[2]` become `path[2] === 'roofs'` / `path[3]`).
- `tool-roofwin.ts` picks meshes by `/^site\.roofs\[(\d+)\]/`; `main.ts` removes a roof window by
  `site.roofs[${s.path[2]}]` (works through the alias but with the old path shape); `tool-roof.ts`
  reads `ed.raw.site.roofs[i]` (use `rawRoofs(raw)` from `src/core/roof-level.ts`); `plan-outbuild.ts`
  and `object-states.ts` read `house.site.roofs` (still right).
