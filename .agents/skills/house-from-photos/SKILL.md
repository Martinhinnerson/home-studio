---
name: house-from-photos
description: Read a real house from photos (the owner's pictures, street view screenshots, aerial images) and make the Home Studio model match - roof shape and angles, eave, ridge and ceiling heights, verandas, windows and doors, colours - then check it against each photo from the same camera place. Use when the owner sends pictures of a house, says the model "doesn't look like the house", "the roof is wrong", "look more closely at the images", or in Swedish "titta noggrannare på bilderna", "taket stämmer inte", "det ser inte ut som huset", "jag har skickat bilder".
---

# The house's outside from photos

`hs` is `bun src/cli/main.ts`. A quick look at the photos gives a model the owner has to correct one message at a
time. **Write down what each picture shows first, with numbers, then build, then compare from the same place.**

## 1. Collect and ask

- Small copies first (`sips -Z 1400 photo.jpg --out small.jpg` on a Mac) in a work folder; brighten dark ones.
- One line per photo in a notes file: which side, taken from where, what it shows. Do not open a photo twice.
- List the sides and parts **no** picture shows and ask for them now. A part nobody photographed is the part that is wrong.
- Ask for the heights the owner knows (ceiling, attic, plinth). Never keep a default height without saying it is one.

## 2. Read: one sheet per side

Fill in [references/reading-sheet.md](references/reading-sheet.md) for each side before changing anything. It asks for
the roof type and both angles measured on the gable, eave and ridge heights from a known scale, every opening with
size and sill, materials, and **what is not there** (chimney, dormers, steps). For a house with more than one roof or
any doubt, give the reading to a second agent that only reads and reports; it is 20 minutes that replaces many rounds.

Two pictures must agree before something unusual goes in. A dark block on a roof in one picture is not a chimney.

## 3. Build from the sheets

Read the revision with `hs inspect <house>`, then one batch per building part, `hs edit <house> --expect REV --write`:

- Roof: `roof.set {type, pitch, lower_pitch, break, overhang, ridge, material}`; a lean-to against a sloping roof
  `roof.set {continues: true}`. `hs edit --help roof` lists dormers, roof windows and chimneys.
- Heights: `floor.set {floor, height}`; a low loft is a floor of its own with its real height, or `ceiling: {knee}`.
- Openings: `opening.add {wall, kind, width, from_start, sill, head, style}`; `from_start` is to the near edge.
- A glazed veranda is fixed glass panels and sliding doors side by side in its walls, with narrow posts between; no
  facade shows between them. Styles: `hs edit --help opening_style`, and docs/agent-guide.md, "Double and sliding doors".
- Colours and facade: `floor.set {facade}`, `wall.paint`, `material.add {like}`; `hs materials --help`.
- Mark everything read from a picture: `{"op":"guess","id":…,"quantities":"all"}`. What the owner said as a number:
  `hs confirm <house> <id> height`.

## 4. Compare from each photo's camera place

```sh
printf 'states: {}\ndate: 2026-06-21\nstart: "13:00"\nweather: clear\n' > day.yaml
hs preview <house> --states day.yaml --width 1400 --out shots \
   --shot road=camera:outdoor:24,-4,1.6,5,4,2,45 --shot lake=camera:outdoor:-12,2,1.7,5,4,2,55
bun .agents/skills/house-from-photos/scripts/compare-page.ts --out compare --title "Photo and model" \
   photos/road.jpg=shots/road.png="From the road" photos/lake.jpg=shots/lake.png="From the lake"
```

For a place you will come back to, keep the photo with a saved view: `view.add {name, camera, photo: views/road.jpg}`
(the picture in the house's own folder), then `hs preview <house> --compare road --out road.png` writes photo and
model side by side in the photo's proportions, `--blend` one over the other. The owner sees the same in the editor:
Views ▸ ⋯ ▸ Compare with photo. Such a photo is left out of what is shared or published.

`camera:outdoor:x,y,z,tx,ty,tz,lens` is where the photographer stood, what they looked at and how much the picture takes in
from top to bottom, in degrees, in house metres, z up from the house's zero (eye height is the ground there plus 1.6;
`hs query <house> ground x,y`). A phone held level takes in about 53 (its wide lens about 90, zoomed twice about 28), held upright about 67.
Always give the lens: without it the camera keeps to the plot and may not stand where you say. The page is a local file.
For one picture: `hs preview <house> --camera x,y,z --target x,y,z --fov 53 --out road.png`, also inside a room.

Walk the same list on every pair, and write the result in the notes:

1. Silhouette: the roof's outline against the sky, and where each roof meets the next.
2. Eave line and ridge: at the right height against the windows? Does the roof come as far down on this side?
3. Every opening: there, right size, right height, right kind. Count them.
4. What the model has that the photo lacks (a chimney, a step in a wall, a strip of facade).
5. Colours and materials.

**Good enough to show:** every side that has a photo has been through the list, and the report names what still
differs and what is guessed. Show the page, not a description.

## Traps

- `--shot view:ID` and `preview --floor all` cut the house open or use a fixed camera; for a photo's place use
  `camera:outdoor:…` with a lens. A camera inside a wall, a hedge or the ground is refused, with what it stands in. `--xray` and `--marks` are not taken together with `--states`.
- An outline from above includes the overhang: walls that look stepped on the map may be in one line. The photo decides.
- Heights from an oblique photo: measure against something in the same plane (a door is about 2.0 to 2.1 m, a brick
  course about 7.5 cm, a facade board a known width), never across depth.
- A thin light line along a steep roof, a white wall outside, grass in a doorway: probably a fault in the model's
  joins, not in the photo reading. Find the part with `hs tour <house> --no-images` and `hs health <house>`.
- Never add what no picture shows, and never write the whole file again once the owner has opened it.
