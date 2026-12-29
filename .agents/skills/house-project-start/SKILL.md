---
name: house-project-start
description: Start a new Home Studio project for a real house and its plot from an address, map data, flight (aerial) images and height data, in the right order so little has to be redone. Use when the owner says "create a new project", "make a model of the house and plot at <address>", "use satellite images / Lantmäteriet data / height data", or in Swedish "skapa ett nytt projekt", "modellera huset och tomten", "använd flygbilder, ortofoto, höjddata, fastighetsgräns". Also when an existing model turns out to stand on the wrong building or to be the wrong size.
---

# A new house and plot from map data

`hs` below is `bun src/cli/main.ts`. Every command is a dry run until `--write`. The rule that saves most time:
**find out what data there is and ask the owner the start questions before modelling anything.** A model traced from a
map picture is thrown away as soon as the surveyed outline arrives.

## 1. Inventory and questions (before any modelling)

- `hs geo account` lists what the map account can give, the direct services **and** the download products: they are
  ordered separately, and one may answer 403 while the other works. It sends nothing of the house. Details:
  [references/data-sources.md](references/data-sources.md).
- Send the owner the start questions in one message: [references/start-questions.md](references/start-questions.md).
  Go on with what does not depend on the answers. "Don't know" is an answer: mark it `guessed` and move on.
- Keep the project outside any public repository. Pictures and scripts go in a work folder, not in the project.

## 2. Place it

```sh
hs new Name.hstudio --template empty
hs geo Name.hstudio set --lat 59.5 --lon 17.5 --north 0 --write     # then: hs geo Name.hstudio show
hs geo Name.hstudio fetch-context --source lantmateriet --radius 150 --write   # or --source osm
hs geo Name.hstudio fetch-boundary --write
hs geo Name.hstudio fetch-heights --radius 100 --write
hs geo Name.hstudio fetch-photo --list                               # which days; then --leaves off --write
```

Each fetch says what it sends (a point or a box, never the house). An address lookup sends the address to a service:
say so first. **Checkpoint: the owner says yes to "this is the building"**, on an aerial picture with the outline drawn
on it and street names, before neighbours are fetched round it. An outline match alone has picked the wrong house.

## 3. Massing

- Footprints from the surveyed outlines, one building part per roof. Draw the outer walls with `wall.add`
  (`hs edit --help wall.add`), sheds and garages with `building.add`, roofs by type only (`roof.set`; `hs templates`
  lists the roof types).
- **Outlines seen from above follow the roof's edge, not the wall.** A step of a few decimetres in a wall line is
  probably an overhang. Check against a photo before modelling the step.
- Make the plot reach 30 to 40 m past the property line (`site.set {plot}`), with the property line as `site.parcel`.
  Water and land must both be right out there, and neighbours stand as plain blocks. See the `plot-surroundings` skill.
- `hs geo Name.hstudio fit --building <lat>,<lon>` turns and moves a house that is already drawn onto its outline.

## 4. Check before showing

```sh
hs check Name.hstudio --strict
hs preview Name.hstudio --view plan --floor site --underlay --out site.png   # the outlines on the aerial photo
hs query Name.hstudio ground 0,0 -12,2                                    # against the height data at known points
hs certainty Name.hstudio
```

- Outlines agree with the aerial photo within about 0.3 m; the shore and the water's level agree with the heights.
- Marks: `confirmed` only for what the owner measured or said as a number. Surveyed outlines and heights stay
  unmarked. Every traced line, and everything read off a picture, is `guessed` (`{"op":"guess","id":…,"quantities":"all"}`).

**Good enough to show:** a site plan and one view from above, with the list of what is guessed and the open questions.
Not more: the owner corrects the big things here in a minute, later it costs a render round.

## 5. Then

1. `house-from-photos`: the house's outside, read from the pictures and checked against them.
2. `plot-surroundings`: garden, water, neighbours, hedges and trees. Before any final picture.
3. `house-proposals-and-renders`: ideas as alternatives, pictures, a film, a page to send.

## Traps

- **After the first hand-over the file is the owner's too.** Never write the whole file again from a script: it
  overwrites what they saved in the editor. Read the revision (`hs inspect`), change with
  `hs edit … --write --expect REV`, and `hs snapshot Name.hstudio create --name before-x` before a large change.
- A scale bar on a web map is easy to misread: check any traced size against one surveyed length.
- A grid in a national system is turned some degrees from true north. Let `geo` do the turning; do not do it by hand.
- Too exact too early wastes the owner's time. Ask what must be right and what only needs to look right.
