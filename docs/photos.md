# Realistic photos

`home-studio photo` makes a realistic still picture of a house and its garden: sunlight, sky, real-looking trees, water,
boards, herringbone floors and roof tiles, from the same `house.yaml` as everything else. It is optional. Without it, nothing else changes.

It needs a Mac with Apple silicon. Blender is not needed. Elsewhere, use `preview` or the editor's **Show ▸ Sun, shadows and lamps**.

## In the editor

Run the editor on that Mac (`bun run dev`) and press **Render** at the top of the drawing. The first time, a button says how much
is downloaded and sets it up. Then choose the view (as in the 3D view, or where the house shows best), the light,
the size and the quality, and press **Render**. It says about how long that takes, and learns from each picture of the house. It goes on while you draw, or with
the panel closed. **Save the picture** puts it with your downloads. An alternative or a design on show is what is rendered.

While it renders, the panel shows the picture so far: a rough first look within some seconds, a little better a few times when the picture is large or fine, and then
the finished picture in its place. **Stop** works all the time, so a wrong view or light need not be waited for. The finished picture is
the same as without the looks, dot for dot; they make the rendering a few percent longer, a small draft up to a tenth.

**As in the 3D view now** shows what the view shows, from the same place: the same floor, with no roof over it, walls
whole, cut at half height or folded down towards the camera, the floors below and the garden as on screen (or the floor
alone), and hidden things hidden. Cut walls are closed on top. With the roof off, daylight comes in from above. At the
whole plot or the roof level the picture is of the whole house with its roofs, without what you have hidden. **Where the
house shows best** is always the whole house. `home-studio photo` renders the whole house too.

- **Size**: the shape of the 3D view, 1280 × 720, 1920 × 1080, 4K (3840 × 2160), square, portrait, or your own width and height.
  A picture that is narrower than the 3D view keeps the whole width of the view and shows more above and below.
- **Quality**: Draft, Normal or High. On an M2, a small house at 1920 × 1080 takes about 10 seconds, half a minute and a minute and a half;
  4K takes about four times as long (High: about six minutes). Much wild grass and many trees can make it three times as long. Draft is already clean; High keeps more fine detail in leaves and shadows.

The size and quality you last chose are remembered for each house, in this browser.

The published site and Home Assistant cannot render: it needs the Mac's own graphics chip, so there the panel says so.

## Set it up from the command line

```sh
bun src/cli/main.ts photo setup         # says what it would fetch
bun src/cli/main.ts photo setup --yes   # about 490 MB down, a few minutes
```

Apple's command line tools are needed (`xcode-select --install`). What is fetched is checked against fixed checksums and
kept in `~/.cache/home-studio/photo` (or the folder in `HOME_STUDIO_PHOTO`). Delete that folder to undo it.

| What | From | Licence |
|---|---|---|
| The renderer, [Bloodshot](https://xerj.org/science/bloodshot-film-studio) 0.1.1, and its compiler | GitHub | MIT |
| Open Image Denoise 2.5.1 | GitHub | Apache 2.0 |
| Trees, ground and sky | [Poly Haven](https://polyhaven.com) | CC0 |

## Take a photo from the command line

```sh
bun src/cli/main.ts photo examples/small-villa/house.yaml --out villa.png
bun src/cli/main.ts photo examples/small-villa/house.yaml --building Garage --fast --out garage.png
bun src/cli/main.ts photo examples/small-villa/house.yaml --camera=-6,-8,3 --target 5,4,2 --date 2026-06-21 --time 20:00 --out evening.png
```

With no view it picks a place where the house shows well, with the sun over the photographer's shoulder. `--view` uses a
saved view, `--alt` an alternative of the house; `--camera x,y,z --target x,y,z` stands anywhere. `--date` and `--time` put the sun where it is then at the
house's place, in daytime. `--size 3840x2160` and `--quality draft`, `normal` or `high` are as in the editor.
`--fast` is small and coarse, to try a view. `photo --help` lists the rest.

A camera that stands inside something would give a black picture. `photo` looks first, in a second or two, and says what it is
(a wall, a hedge, a neighbour's block, a loft, the ground, water) with exit code 2, before it renders. In a room is fine, and a tree in front
of the camera is left out of the picture anyway. `--anyway` renders it all the same.

For a film along a saved walkthrough or the tour of the views, see [Films](film.md).

Nothing about the house leaves the computer: setup only downloads, and the picture is made on the Mac.

## Light in the rooms

A picture is exposed for a sunny garden, and by that measure a room is nearly black. So with the camera in a room, the house's lamps are lit,
bound to a light or not, and a plain soft light without highlights adds what they lack: a room with few lamps or none is as light as the
others. How the lamps share the light follows their `lumens`, `kelvin`, points and kind, but the level is chosen for the picture, not
calculated in lux. Every room the light reaches is lit, through an open doorway or up a gallery; what is behind a shut door costs no time.
The ceiling is the plain white one a room has unless the file names another.

- `--lights auto` (the default) does this in a room and changes nothing in a picture from outside, at any hour: there the sun gives the light.
- `--lights on` also lights the lamps and the rooms seen from outside, for an evening. There is still no night.
- `--lights off` is daylight only, as pictures were before.

The editor's **Render** follows `auto`. A view with the roof off is lit by the sky and stays as it is.

```sh
bun src/cli/main.ts photo examples/small-villa/house.yaml --camera 0.4,3.6,1.5 --target 6,0.8,1.2 --fov 65 --out living-room.png
```

The renderer is built anew for this, once: `photo setup` says so after an update (about a minute, nothing new to download when the parts are there).

## What is real and what is not

- The house, the ground's shape, and each tree's place, kind, height and width come from the house file.
- The trees are look-alikes: one pine, one spruce and one leafy tree, turned and scaled. A birch is drawn as the leafy tree. A tree right
  in front of the camera is left out, and `treesLeftOut` says how many.
- Grass stands up as real blades within 75 m of the camera: short on a lawn, tufts with dry straws where the ground's material is a
  grass that is not a lawn (`pattern: grass`). On steep ground of that kind the picture also lets bare rock come through. That rock is made
  up, as are the leaves on hedges and bushes.
- Heather (a bush named heather, ljung or Calluna) on such ground is a knee-high carpet several times wider than the plant in the plan, and neighbours run together, so a few
  plants cover a slope; other bushes there grow loose. In a lawn on a wild plot
  the heather makes smaller patches; in an ordinary garden plants keep to the size and shape they were given.
- By a lake or the sea a wild plot's rock is bare and goes on down under the water.
- Outside the plot the picture makes up plain land with woods in the distance. By more than 500 m² of water, that water goes on to the horizon; where a whole side of the plot is land, the land goes on behind it (#926).
- It is always a summer day with some clouds. Lamps are lit in pictures from inside a room, see below; from outside only with `--lights on`.

## How it works

The editor sends the house and its own models to its local server (`src/app/photo-api.ts`): this computer and the editor's own page
only, one picture at a time, stopped after 20 minutes, or up to an hour for a large and fine one. The work is done by a program of its own, `src/photo/job.ts`.
For the 3D view as it is, the page also sends what the view shows (`src/app/photo-shown.ts`), and `src/photo/shown.ts`
takes the rest away from the built house, by the editor's own rule for what a view shows.

`src/photo/live.ts` gives the picture so far (#867): it keeps the renderer running as Bloodshot's viewer worker and asks for a few small
pictures with few light paths, each smoothed, and then for the picture in full. The worker can also add light paths to a picture it has,
but it cannot smooth that sum, and an average of smoothed parts is a little less exact than one whole, so neither is used for the finished
picture. If the worker is missing, refuses or ends, the picture is rendered in one go with `--still`, as `home-studio photo` always does.
The job ends the worker when it is done, stopped, or its server is gone.

`src/photo/scene.ts` turns the built model (`src/build.ts`) into a glTF scene, `patterns.ts` draws boards, tiles, bricks, herringbone and lattice,
`grass.ts` grows the grass,
`shot.ts` places the camera and the sun, `stand.ts` asks `src/geom/camera-place.ts` whether the camera can see anything (#932), `lights.ts` lights the rooms (#933), and `photo.blood` is the small Bloodshot program that renders it. `setup.ts` fetches
the parts and thins the trees (`foliage.ts`) from millions of triangles to a fraction of them. `test/photo.test.ts`, `test/photo-shown.test.ts`, `test/photo-lights.test.ts` and `test/photo-live.test.ts` cover all but
the rendering itself, which needs the Mac's graphics chip: after a change there, take a photo and look at it.
