# The home inside its building (#917)

Status: being built, 2026-12-29. The owner asked: when an apartment is modelled, show it in the apartment house it is in, on the right floor and in the right place, with the rest of the building as a simple white model.

## What the user does
1. **Choose the building**: House settings ▸ Place on map ▸ *The building your home is in*. Click it on the map (the outlines the map already has), or draw a rectangle by width and depth when there is no map. OpenStreetMap's outline, number of floors, height and roof are taken where it has them; the rest are guesses, marked as such.
2. **Say which floor**: "Floor 3 of 6". The ground moves, the home's own numbers do not.
3. **Put it in place**: the home is laid against the building's walls by itself; drag it, turn it a quarter, or nudge it with the arrow keys, seen from above.
4. **Make it look right**: number of floors, floor height, roof and its height, rows of windows per side, colour. A link opens the place in Google Maps or Street View to look at and count; nothing is copied or traced from there (their terms do not allow it).

## What is seen
- **3D, whole house**: the white building with its windows as plain darker panes, the home in its real colours in the opening it takes. *Building round the home* in Show: Whole, See-through, Cut above the home, Off.
- **A floor in 3D and the plan**: the building's storeys above are never in the way; its outline is a faint line in the plan, and what of it lies beside the home is a flat pale area.
- Sun, shadows and sun hours count the building: a flat facing a wing of its own house gets less sun. The home's own windows are never covered by it.
- The same in the published view, the Home Assistant card and pictures.

## The file
```yaml
site:
  within:                      # the building the home is in: context, never part of the home
    name: Lakeside court       # optional
    outline: [[-14, -6], [22, -6], [22, 8], [-14, 8]]   # model metres, counter-clockwise or not, may be concave
    floors: 6                  # storeys above the ground
    on_floor: 3                # the storey the home's lowest floor is on; 0 is the ground floor
    floor_height: 2.9          # floor to floor
    ground_height: 3.4         # optional: the ground floor's, when it differs
    plinth: 0.4                # optional: the ground floor's level above the ground
    roof: {type: gable, height: 3}   # flat (default), gable, hip; the ridge follows the longer side; overhang optional
    windows: {spacing: 3, width: 1.4, height: 1.4, sill: 0.8}   # false for none; per side: sides: {2: false}
    color: '#f4f3ef'           # optional
    guessed: [floors, floor_height]   # optional, as elsewhere
```
- The home never moves: with `within`, the ground lies `plinth` + the storeys below under the home's lowest floor. This gives `site.grade`; a `grade` written too is refused with a plain message, and setting `within` through the op removes it (Undo brings it back). A floor that says `below: closed` / `above: closed` keeps that; without it, `on_floor` above 0 counts as closed below, and `floors` above the home as closed above (heat, health, tour).
- Moving the home in the building moves `outline` (and `site.geo`'s place with it, in one undo step), never the home.
- Where the home is: on its storeys the building is the outline less the home's outer walls. Nothing coincides with the home's facade (a small set-back, no flicker).
- A garden, terrain, other `site.buildings` and neighbours stay as they are; the neighbour on the same spot is left out.
- Privacy as `site.parcel`/`site.context`: the outline can identify a home; it is left out of what is shared without the place, unless the house has no place on the map at all.

## Decided while building
- `outline`, `floors` and `on_floor` are needed; everything else has a usual value (floor height 2.9, no plinth, flat roof, windows 1.4 x 1.4 every 3 m, sill 0.8). A pitched roof without a height is 3 m high.
- `site.set {within: {...}}` merges by key (null goes back to the usual), so one number can be changed alone and comments stay. A key that is set is no longer in `guessed`.
- The home's own storeys follow its floors' levels, the others `floor_height`; a home that has more floors than the building has left reaches into its roof (with a warning).
- Moving the home moves `site.geo`'s anchor (and bearing, when turned), so the building stays where it stands on the map. Other things of the plot do not move.

- From outside the building's part over the home starts at the home's own ceiling; seen cut, the home stands open.
- A deck at a floor of a home above the ground floor is a balcony slab.
- Shared without the place: the whole of `within` is left out (also from alternatives and their edits) as soon as anything in the archive says where the house is.
- twin.json carries the shape's numbers without the building's name; the viewer (1.18) makes the building from them, so house.glb is unchanged.
- On the whole plot's plan the building is a light area, nearly opaque, over what lies on the ground there and under the home's own balconies. Side by side's 3D pane has a `WithinView` of its own, so it shows what the editor's 3D shows.
- For the check of the house (core/within-checks.ts): a window that looks into the building, over a balcony or not; a door that does, when it opens on a balcony, slides as a patio door or is all glass (any other door may lead to the stairs, so it is not told of); and a home whose walls and rooms stand farther out than a balcony hangs, 2 m. Balconies themselves never count as sticking out.
- Not in, and fine for now: facade and section drawings, exported plans and sheets, `photo`.

## Parts
1. Format, ops, geometry, build, viewer, plan, sun, CLI (`site within`), agents' docs.
2. The dialog and House settings, Show's choice, Search, Swedish, README and project page, the apartment template offers it.
3. Later: ask the connected AI to read the number of floors, roof, windows and colour from the owner's own photo.
