# Reading sheet: one per side of each building

Copy this into the notes file and fill it in from the pictures **before** editing. Numbers with their source; a
question mark where you cannot tell. An empty line is a question for the owner.

```
Side: (north / south / east / west, or "towards the road")      Pictures: (file names)
Camera: about (x, y) in house metres, eye height, looking at (x, y)

Scale used: (a door 2.05 m, a window the owner measured, a board width, the surveyed wall length)

Building parts seen on this side, left to right:
  1. (main body / lower wing / veranda / porch) width … m, wall height to eave … m
  2. …
Walls: in one line, or stepped? By how much, and is the step the wall or only the roof's edge?

Roof of each part:
  type (gable, hip, gambrel, half-hip, shed, flat, lean-to against …)
  angles: lower … °, upper … ° (measured on the gable: rise ÷ run, see below); break at … m in from the wall
  eave height … m above the plinth; ridge height … m; overhang … m at the eave, … m at the gable
  does the roof come equally far down on both sides?            covering and colour:
  on the roof: chimney? dormers? roof windows? vents? (write "none seen in pictures A and B" when so)

Openings, left to right, per part:
  kind (window / door / glass panel / sliding door), width × height, sill above floor, panes or bars, colour
  …
Gable: a window in it? how high above the eave line?

Facade: material, direction of boards, colour; corner boards and trim; plinth height and colour
Attached: steps, a deck, railings, a heat pump, downpipes, lamps
Ground: level with the plinth, or falling which way?

Not visible from here: …
Conflicts with other pictures or with the map outline: …
```

## Measuring on a picture

- **Angle of a roof on a gable seen nearly straight on:** take two points on the slope, read the pixel offsets;
  pitch = atan(rise ÷ run). On a gambrel do it for the lower and the upper slope apart. On a gable seen at an angle the
  run is shortened: use the eave and ridge heights and half the surveyed width instead.
- **A height:** metres per pixel from a known vertical length in the same wall plane, as near the unknown as possible.
  Check with a second known length; more than 5 % apart means the picture is too oblique for this.
- **Ceiling height from outside:** eave height minus the plinth and the roof's build-up is only a rough bound. Ask.
- **A width along a wall:** pixel share of the surveyed wall length, after allowing for perspective (use both ends).
- **Colours:** read them in shade and in sun and take the middle; a photo at dusk is darker than the paint.

## What to hand a second reader

When a second agent does the reading, give it: the small copies of every picture, the map outline with a metre grid,
the current model's pictures from the same places, everything the owner has said in their own words, and this sheet.
Ask it to read and report only, with a list of differences between model and pictures ordered by size, and to say
which picture each number comes from.
