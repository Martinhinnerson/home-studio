# Hillside House

A fictional family house set into a south-facing slope. The plot is 42 × 37 m. It rises about 5.5 m from the meadow at the bottom to the street at the top. The house is 12 × 9 m on two levels. You arrive from the street on the uphill side, at the entrance level. The lower level is cut into the hill and walks out onto a terrace and the garden on the downhill side.

## The house

- **Entrance level (z 0, larch cladding).** The front door opens from the forecourt under a small canopy into a hall with a U-shaped stair. A WC, a boot room with a coat closet and a pantry sit along the buried north side. The whole south side is one living room and kitchen with the view. It has a sofa facing the windows, a dining table for four under a pendant, and a kitchen run with an island. A glazed door leads onto the balcony over the terrace. A study opens off the living room.
- **Garden level (z −2.7, board-formed concrete).** The stair comes down into a lower hall. Two bedrooms and a garden room face the garden, and the garden room has a glazed door onto the walk-out terrace. The bathroom and a utility room with the washer, the dryer and the heat pump sit in the part of the level that is under the hill and has no windows.
- A mono-pitch standing-seam roof is low over the entrance and lifts towards the view. Every door opens clear of the furniture, no window is blocked, and there is a walkway past every piece. `home-studio tour` reports no findings.

## The terrain features it shows

| Feature | Where |
|---|---|
| Terrain (#247) | Four corner heights, contour lines for the street, the upper bank and the lower meadow, and three spot heights (a knoll, a rain-garden hollow and the meadow brow). Three flat pads are cut into the slope: the forecourt at the entrance level, the walk-out terrace 4 cm under its paving, and the orchard bench half-way down. The grid is 0.25 m. |
| Foundation (#248, #379) | `foundation: {type: walkout, level: -2.7, slab: 0.2, wall: 0.3}`. Run `home-studio foundation … --compare slab,walkout,stepped`. |
| Retaining walls (#252, #383) | The **west wing wall** beside the terrace grows from nothing at its south end to about 0.7 m at the house (`retain.stations`). The **orchard wall** turns the corner from the terrace to the lawn and holds the orchard bench about 1.1 m up. The **forecourt wall** holds the bank behind the parking. `home-studio suggest-walls` has nothing left to suggest. |
| Graded driveway (#249, #380) | The drive falls 0.69 m from the street to the parking space at a steady 8.3 %, inside its `max_slope: 10`. Its `widths` are 4.4 m at the street, a 3.4 m lane on the slope, and 4.4 m again at the parking. |
| Graded garden path (#249) | The path runs from the forecourt down the east side (11.8 %), level across the orchard bench, then on down to the lawn beside the terrace (10.4 %). Its `max_slope` is 12. |
| Terrace, deck and balcony | The walk-out terrace has a table and a lounge corner. There is a timber deck on the orchard bench and a balcony with a glass railing over the terrace. |
| Parcel and setbacks (#253, #384) | The parcel has a 6 m setback on the street side and 4 m on the other sides. `home-studio query … setbacks` gives the nearest edge as 7.36 m away. The site drawing's parcel layer draws the guide. |
| Garden | Plantings grown from a seed: a shrub and grass bank on the west side, a birch grove, a spruce screen and the forecourt bed. There are also apple and pear trees on the bench, an oak in the meadow, a rain-garden pond, a street hedge, a mesh boundary fence and bollard lights along the drive and the path. |

## Other features it shows

| Feature | Where |
|---|---|
| Opening styles (#357) | Full-glass doors to the balcony and the terrace, with fixed lights beside them. |
| An opening's own head (#533) | The glazing on the view side is taller than the floor's other doors and windows: the entrance level's windows and balcony door reach 2.4 m, the walk-out door and its fixed light 2.3 m. |
| Components (#222) | The garden chairs, the bedside tables and the desk chairs are each defined once under `components:`. The terrace chairs use a component that starts `like` the balcony chairs' one and stands them on the paving. Change a component and every chair or table that uses it follows. |
| Layout checks (#498) | `check` and `tour` find no door swing or passage blocked by furniture, no window blocked and no walkway cut off. |

## Try it

Run `bun run dev`, then open [Hillside House in Site view](http://localhost:5173/?example=hillside-house&view=site) on the port the server shows.

From the repository root:

```sh
H=examples/hillside-house/house.yaml
bun src/cli/main.ts check $H --strict
bun src/cli/main.ts tour $H --no-images
bun src/cli/main.ts foundation $H --compare slab,walkout,stepped
bun src/cli/main.ts suggest-walls $H
bun src/cli/main.ts query $H profile driveway
bun src/cli/main.ts query $H profile garden-path
bun src/cli/main.ts query $H setbacks
bun src/cli/main.ts profile $H --from 5.6,-14 --to 5.6,20 -o /tmp/hillside-profile.svg
bun src/cli/main.ts drawing $H --site --out /tmp/hillside-site.pdf
bun src/cli/main.ts section $H a -o /tmp/hillside-section.svg
```

Two sections are saved. A–A runs south to north through the walk-out door, the stair and the front door. B–B runs through the orchard bench and its wall.

The example uses only the standard terrain and garden fields. It needs no external models and no Home Assistant connection. The light and media entities in it are placeholders.
