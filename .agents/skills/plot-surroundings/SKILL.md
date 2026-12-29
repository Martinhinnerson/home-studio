---
name: plot-surroundings
description: Model what is around a house in Home Studio so pictures look like the place - water and land where they really are, the shore, neighbouring houses as blocks, hedges, trees by kind and height, decks and jetties, lawn or wild ground - from aerial images and height data. Use when the owner says "make the garden more realistic", "there is water where there should be land", "add the neighbours", "there is a hedge along the plot line", "estimate bushes and trees from the satellite images", or in Swedish "gör trädgården mer realistisk", "det är vatten där det ska vara land", "grannhusen", "häck längs tomtgränsen", "träd och buskar från flygbilden", "brygga", "trädäck".
---

# Garden and surroundings

`hs` is `bun src/cli/main.ts`. Do this **before any final picture or film**: a wrong shore or a missing neighbour is
seen at once in a render, and then every picture is made again. The model must reach well past the property line.

## 1. Frame

- Plot 30 to 40 m beyond the property line on every side that will be seen (`site.set {plot: [x0,y0,x1,y1]}`); the
  property line itself is `site.parcel`. Fetch heights for the whole of it: `hs geo <house> fetch-heights --radius 100 --write`.
- Put the aerial photo in the model's frame: `hs geo <house> fetch-photo --list`, then `--leaves off --write` (in Sweden;
  otherwise see `house-project-start`, references/data-sources.md). Use a photo without leaves for ground, hedges and shore, one with leaves for crowns.
- Ask the owner what grows there and what must show. One sentence from them beats an hour of guessing from above.

## 2. In this order

1. **Water and land.** Draw every water as a `water` feature along the real shore, also outside the property line,
   and leave land as land out to the plot's edge: `feature.add {type: water, points}`. The shore is where the height
   data meets the water's level; check points with `hs query <house> ground x,y`. A rendered picture continues what
   lies at the plot's edge to the horizon, so a lake on one side must not touch the other sides.
2. **Neighbours and other buildings** as plain blocks at their surveyed outlines: `building.add {building, rect,
   height, room: false}` and a roof by type. `site.context` outlines show in the editor's map but not in a rendered
   picture. Mark heights `guessed`. Check the building map for small sheds the photos hide under trees.
3. **Lines along the plot:** hedges (`feature.add {type: hedge, points, height, width, gates}`), fences, walls. A hedge
   has its real height: one taller than a person hides the neighbour, and the owner will notice.
4. **Hard and built ground:** drives, paths, paving, decks. A deck or jetty over water or falling ground stands on
   posts (`hs edit --help feature.add`: `under`); a deck that meets a building or the shore must touch it, not stop short.
5. **Trees,** each where a crown shows: `item.add {site: true, type: tree, shape: pine|conifer|birch|round, h, r}`.
   With a canopy height grid: `hs site trees <house> --chm file.tif` (dry run first). Ask pine or spruce: heights
   cannot tell, and they look nothing alike.
6. **Ground cover:** lawn where it is mown (`ground.add {surface: grass}`), wild grass, heather and bare rock
   elsewhere (docs/photos.md, "What is real and what is not"), bushes with `planting.add`.

One `hs edit <house> --expect REV --write` batch per step, on a copy first when the owner has the house open.
Everything placed from a picture: `{"op":"guess","id":…,"quantities":"all"}`.

## 3. Check

```sh
hs check <house> --strict
hs preview <house> --view plan --floor site --underlay --out site.png   # the outlines on the aerial photo
hs tour <house> --no-images                                      # floating, clipping and terrain findings
hs photo <house> --camera=-30,-35,30 --target 0,5,0 --fov 50 --fast --out air.png
```

- No tree, hedge or building in water; nothing floats over or sinks into sloping ground.
- From the air: water and land on the right sides, out to the horizon. Each neighbour is there.
- A draft from every place a final picture will be taken, **before** the final ones.

**Good enough to show:** the plan agrees with the aerial photo, and one draft from above and one from eye height look
like the place to someone who knows it. Tree heights and kinds are listed as guessed.

## Traps

- **A camera inside a neighbour's block, a hedge or the ground sees nothing.** `photo` and `preview` refuse it and say
  what it stands in. After adding surroundings, check every saved camera place again.
- Shore from one source and trees from another put trees in the water: use one frame for both.
- An aerial photo taken at an angle moves tree tops sideways from their trunks, more for tall trees.
- Round green balls are not wild bushes, and spruces are not pines. Ask what grows there and name plants by kind.
- "As good as that other project" means the same level of detail, not the same plants: model only what this place has.
- Hundreds of trees and much wild grass make each picture several times slower: draft with `--fast`.
