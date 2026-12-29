# Data sources, in the order to try them

`hs help geo` and docs/map-sources.md describe each fetch, what it sends and its licence. This file is the order of
work and what each source is good and bad for.

| Need | First choice | Else | Watch out |
| --- | --- | --- | --- |
| Where the address is | the owner points at it on a map | an address search (sends the address: say so first) | several services may not know a small road; do not spend long, ask |
| Building outlines | a national survey's buildings (`geo fetch-context --source lantmateriet`) | OpenStreetMap (`--source osm`) | outlines follow the roof edge; small sheds may be missing; a building near a border may be in the next district's file |
| Property line | `geo fetch-boundary` | `import-parcel` from a file | not legally binding; a traced line is `guessed` |
| Ground heights | `geo fetch-heights` (1 m bare ground) | `terrain import <file>`; `--source copernicus` only for the broad slope | a surface model counts roofs and trees as ground |
| Aerial photo | `geo fetch-photo` (`--list` first; `--leaves off` for ground and shore, `--leaves on` for crowns) | the editor's Underlay ▸ From map | check the date; a photo taken at an angle moves tree tops and roofs sideways |
| Tree heights | a canopy height grid (`hs site trees <house> --chm file.tif`) | shadows and the owner's photos | heights cannot tell pine from spruce: ask |
| Roof and wall heights | the owner; a surface model minus the ground | photos with a known scale | defaults are not data: ask before using 2.4 or 2.5 m |

## Direct services and download products

A survey account often has two families of products: services that answer a question at once, and files to download.
They are ordered and approved separately. `hs geo account` says which ones answer and which are not ordered, before
anything is fetched. Send only the box round the plot. Never print the account's name or password.

`geo fetch-context` and `geo fetch-boundary` use the direct services, `geo fetch-heights` and `geo fetch-photo` the
download catalogue. `geo fetch-context --source lantmateriet` takes the downloaded buildings file by itself when the
direct service answers 403, and says so. For a buildings file or aerial photo from elsewhere, cut out the plot's box with
a script in the work folder and bring the result in: outlines as walls or as the context file, heights with
`terrain import`, a picture as an underlay (`hs edit --help underlay.set`).

## Putting a picture in the model's frame

`geo fetch-photo` does this for Lantmäteriet's photo: `preview --view plan --floor site --underlay` then draws the plan's
outlines on it, and `--bounds x0,y0,x1,y1` goes closer. For a photo from elsewhere, place it as an underlay the same way,
or resample the photo into the model's own metres (origin and north from
`hs geo <house> show`) and draw a metre grid on it, then crop `preview --view plan --floor site --bounds x0,y0,x1,y1`
to the same box. Two pictures in one frame show a 0.3 m error; a look at two differently turned pictures does not.

## What the first projects taught

- A footprint traced from a web map can be far off in size while the surveyed outline is there to be fetched.
- Real heights and a real photo that arrive after the garden is modelled mean the ground, the trees and the shore are
  done again, and every picture rendered again. Get them first.
- A shore line from one source and trees from another put trees in the water. Use one frame for both.
