---
name: house-proposals-and-renders
description: Show ideas for a house in Home Studio without changing it - a planned extension, room layouts and styles as alternatives, before and after, realistic pictures, estate-agent style wide-angle shots, a short film, drawings, and a page to send to others. Use when the owner says "make some proposals", "try different styles", "render nice pictures", "as if an estate agent took them", "a small video", "before and after", "how can I share this", or in Swedish "gör några förslag", "olika stilar", "rendera bilder", "som om en mäklare tagit dem", "en liten video", "före och efter", "pappersskissen", "ge mig länken", "dela med andra".
---

# Proposals, pictures and films

`hs` is `bun src/cli/main.ts`. The house file is what exists today. Ideas live beside it until the owner chooses.

## 1. Understand the request

- "More proposals" can mean other **styles** (colours, materials, fittings) or other **layouts** (where things
  stand). Ask which in one line, or make one of each and say so, before rendering five of the wrong kind.
- **A sketch or drawing:** say back in words what you read before building it: which edge is north, which walls and
  rooms stay, what stands on which wall. Use something drawn on both the sketch and the model to fix the direction.
- Words for the page: these are **proposals**. Never "the chosen", "the final" or "selected" unless the owner said
  they decided; pressing Choose in the editor to look at one is not a decision.

## 2. Keep today, planned and ideas apart

| What | How |
| --- | --- |
| A planned extension or change | its walls, rooms and things in a part with `built: false` (`part.add`, `part.set`); pictures and exports leave it out until built |
| Ideas to compare | `hs alt create <house> "Name" --ops ops.json`, then by the short name `hs alt list <house>` prints: `hs alt show <house> <name> --preview out.png`, `hs alt compare <house> <name>` |
| Several layouts from one state | `hs trial run <house> <set> --from REV --layout a=a.json --layout b=b.json` |
| The owner picks one | `hs alt adopt <house> <name> --expect REV` (keeps the earlier house as an alternative) |

**"Before" is a state of its own, not "after" with the new part hidden.** Where the plan turns a window into a
doorway or an outer wall into an inner one, today's house still has the window and the facade. Keep today's state
(a snapshot, or an alternative named for it) and check it against a photo of today before any before-and-after.
Everything that belongs to the planned part (lamps, fittings, floor in the doorways) must be a member of the part.

## 3. Pictures

```sh
hs photo <house> --camera=-6,-8,1.6 --target 5,3,2 --fov 55 --fast --out draft.png          # try the view first
hs photo <house> --camera=-6,-8,1.6 --target 5,3,2 --fov 55 --size 1920x1080 --out final.png
hs photo <house> --alt <name> --view <saved view id> --out idea.png
hs preview <house> --camera 5.3,2.3,1.45 --target 3.6,0.8,1.0 --fov 72 --width 1800 --out bath.png   # seconds, evenly lit
hs preview <house> --states day.yaml --out rooms --shot bath=camera:ground:5.3,2.3,1.45,3.6,0.8,1.0,72   # many in one run
hs drawing --help      # plans, facades and sections to go with the pictures
```

- Drafts of every view first, small. Let the owner pick views. Then full size, one at a time, and put each on the page
  as it finishes. A full-size picture takes minutes; a wrong view found afterwards costs the same again.
- Save the camera places (`view.add`, or a list in the work folder) so a later round renders the same views.
- Wide angle like an estate agent: `--fov 70` to `75`, in `photo` and `preview`, at 1.3 to 1.5 m, from a corner. Eye height outside 1.6 m.
- Inside, `photo` lights the house's lamps and adds a plain light where they are few, so dark rooms come out well too. From
  outside nothing is added: `--lights on` for an evening picture with lit windows. For a quick look, or many frames,
  `preview --camera … --target … --fov 72` draws the room evenly lit, with whole walls and the ceiling. (`day.yaml` is a
  scenario file with another day, hour or lit lamps, see `hs help preview`.)
- Look at every finished picture yourself before the owner does: a part showing
  through a roof or wall, ground in a doorway, a mirror or tap gone black, a downpipe indoors.
- Never render on top of an old file name and assume it changed: check the time or write to a new folder.

## 4. A film

`hs film` makes it from a saved walkthrough: a dry run for the time, a `--quick` one to see the way, then the realistic
one. Details and traps: [references/film.md](references/film.md).

## 5. A page to send

- While working: a plain page in a folder on the owner's own network, newest on top, old pictures moved to an
  archive folder, never deleted. Say that the link only works on that network.
- `hs share <house> --out DIR` makes a 3D view to send; it leaves out the address, coordinates, names and records.
- Publishing anywhere outside the owner's computer is the owner's decision each time. Ask, say what the page
  contains, and say who can see it.

**Good enough to show:** drafts that the owner can say yes or no to. Final pictures only of views they picked.

## Traps

- A fault in a picture is often a fault in the program. Reproduce it on a made-up house, never the owner's
  measurements, and file it; work round it on a copy meanwhile.
- A change to the house (a fitting, a door) must reach every alternative that shows it, or the pictures disagree.
- After any change to the surroundings, cameras may stand inside something: draft every view again. `photo` and
  `preview` say so at once and make no picture (exit code 2 and 1).
- Do not put text in the film or on the page that decides for the owner.
