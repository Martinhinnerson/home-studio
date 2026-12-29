# A short film from the model

`hs film` makes one from a saved walkthrough (`paths:`) or the tour of the saved views. Options and times: docs/film.md.

```sh
hs film <house> --path walk --dry-run                                  # frames, length, doors, estimated time; draws nothing
hs film <house> --path walk --quick --size 640x360 --out try.mp4       # the way it goes, in the plain 3D look
hs film <house> --path walk --title "…" --captions rooms --out film.mp4   # realistic pictures
```

- Always in that order. Realistic pictures take many seconds each: ten seconds of film can take an hour. Say the
  estimate to the owner before starting, and start long ones when the computer is free.
- Doors on the way stand open by themselves; the house file is not changed. Ctrl+C stops, the same command goes on.
- Scenes of their own (today and planned, a still with a slow zoom): one film each, then join them with `ffmpeg`. It is
  not part of Home Studio: check `ffmpeg -version`, and ask before installing anything.
- Before and after: the same camera on today's state and on the proposal. Check "before" against a photo of today.

## Traps

- **Look at the quick film before the realistic one.** Indoors the camera goes straight between two views, also through
  stairs and furniture: put a view on each side of what it should go round. The dry run warns where that happens, with the
  time and the thing (`through` in its JSON). It is a warning only: mend the way before the long run.
- Rooms are lit by their lamps and a soft light, the same through a whole scene (`--lights auto`). For daylight only use
  `--lights off`: rooms far from windows are then dark, also with the extra light it takes in (`--indoors`, 6 then).
- Planned parts are left out, as in all pictures. For the "after" scenes use an alternative (`--alt`).
- Look at stills from the finished film, start, middle and end of each scene, and say that you have not watched it
  through if you have not.
- Shrink the film for a phone (`-crf 24`, 1280 wide) before putting it on a page.
