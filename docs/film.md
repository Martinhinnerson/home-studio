# Films

`home-studio film` makes a film of a house from its `house.yaml`: along a saved walkthrough (`paths:`), or as the editor's tour
through the saved views (`views:`). The frames are realistic pictures, made as [`home-studio photo`](photos.md) makes them (a Mac
with Apple silicon, after `photo setup`), or, with `--quick`, the ordinary 3D view in Chrome, to try the way out first.

```sh
bun src/cli/main.ts film house.yaml --path walk --dry-run                      # how long, how many pictures, how much time
bun src/cli/main.ts film house.yaml --path walk --quick --out try.mp4          # a quick look
bun src/cli/main.ts film house.yaml --path walk --out walk.mp4 --title "Our house" --text "In through the front door" --captions rooms
bun src/cli/main.ts film house.yaml --tour --out tour.mp4 --size 1920x1080 --fps 24
```

Save views in the editor's Views panel or with `edit` (`view.add`), and list them in a walkthrough:
`paths: [{id: walk, name: Walk in, duration: 20, views: [street, door, hall, living]}]` ([agent guide](agent-guide.md), Saved views).
Put a view on each side of a doorway: the way between two views is a straight line, also through furniture and stairs. The dry run
and the real one warn where the camera is inside something, with the time in the film (`at 6.2 s the camera goes through
'Oak stairs'`; `through` in the JSON line). The film is made all the same: move a view, or put one more in between, to go round it.

## How long it takes

`--dry-run` draws nothing and prints the frames, the film's length, the number of different pictures and an estimate. A real run
says the same first, and after two pictures how long is really left; the next dry run with the same folder, size and quality
uses that. Measured on an M2 that did other work too, with the small villa at `draft`: 0.5 to 1 s a picture at 320 × 180, 10 to 13 s
at 1280 × 720, and 22 s when the Mac was very busy. So 10 seconds of film at 30 frames a second and 1280 × 720 is one to two hours.
The rooms' lights cost little: 41 of them made a picture a tenth slower. Fewer frames (`--fps 24`), a
smaller `--size` or a shorter walk (`--seconds`) help most. The quick look takes about a tenth of a second a frame.
A frame that shows the same as another, as when the tour pauses, is drawn once.

## Stop and go on

The pictures wait in a folder beside the film (`walk.frames`, or `--frames DIR`). Stop with Ctrl+C and give the same command
again: what is finished is used. A picture's name is made from all that is in it: the house as built with its doors and sun, the camera, the size
and the quality. So a changed house, way or setting draws anew exactly what it changes, and other titles or captions draw nothing.
When the film is done, pictures it does not use are removed from the folder. The folder may then be deleted.

## What the film does

- **The way.** A walkthrough through views goes at one even speed, with a soft start and end and rounded corners, at the views' own
  heights; `--seconds` sets its length. A walkthrough with `keyframes:` keeps their times. The tour flies, pauses and cuts by the
  views' `travel` and `hold`. Between views of which one is in a room, the camera goes straight; between views outdoors it swings round what
  it looks at, as in the viewer.
- **Doors** the camera goes through stand open from the first frame, sliding ones too; an overhead garage door is out of sight.
  Other doors are as the house file draws them. The file is not changed.
- **Roofs.** The whole house is shown, as in a photo. A view that names a `floor` and stands above its ceiling shows that floor open.
- **Light.** One sun for the whole film: a good one for where it starts, or `--date` and `--time`.
- **Lights.** As in [`photo`](photos.md), the rooms are lit by the house's lamps and a plain soft light (`--lights auto`). They are chosen
  once for a scene, from its whole way: the rooms the camera comes to and those their light reaches. So a room seen from the garden
  through the open door is lit already, and nothing changes at the threshold. A scene that stays outside gets none; `on` lights every room
  and the garden's lamps there too. A floor seen open from above has the sky in it and gets none. At most 48 lights in a scene: if the
  way needs more, whole rooms it does not come to are left out, the farthest first, and then lamps side by side in one room
  become one of their joint strength, so that no room goes dark or changes. With `--lights off` there is daylight only, and
  indoors more of it is taken in, coming on softly at the door (`--indoors`, 6 times then, otherwise 1: as outdoors).
- **Words.** `--title` and `--text` give a first card, `--card` one with the house's and the walkthrough's names.
  `--captions rooms` or `views` writes the name of each as the camera comes to it.
- `--alt` films an alternative. Planned parts are as in `photo`. There is no sound.

## The film file

ffmpeg joins the frames when it is there (on the path, or `--ffmpeg FILE`). Otherwise the project's own Chrome plays them
through once and records them; that takes as long as the film is, and on a busy computer the timing may be less even. `--join none`,
or when neither works, leaves numbered pictures (`frame-00001.png` ...) and prints the line that joins them. Nothing is installed or fetched, and
nothing about the house leaves the computer.

## How it works

`src/film/plan.ts` works out everything before anything is drawn, from `src/core/views.ts`, `src/viewer/view-tween.ts` and
`src/app/film-plan.ts`; `doors.ts` opens the built doors, `lights.ts` chooses the lights (from `src/photo/lights.ts`), `through.ts` finds where the camera goes through things (`src/photo/stand.ts`), `words.ts` draws cards and captions, `pictures.ts` is the folder and
`join.ts` makes the file. `draw.ts` writes each scene once (`src/photo/render.ts`) and `worker.ts` keeps the renderer running and only moves its camera.
The renderer reads its exposure and lens at the start only, so while these change they go in steps, and the
rest is done to the picture. `quick.ts` draws with the editor's own view. `test/film-command.test.ts` and `test/film-lights.test.ts` cover all but the drawing
and the joining itself: after a change there, make a tiny film and look at it (`--size 320x180 --fps 2`).
