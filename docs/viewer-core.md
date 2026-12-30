# The viewer core and its modules (#579)

`src/viewer/core.ts` is the card's renderer: the class `HouseCore` (docs/viewer-contract.md, section 6). It was one file of 7,045 lines. What stands on its own has moved to the files below, as it was, with its comments. Nothing about the bundle, `ext`, the events or the look changed.

## Rules for the seams

- A module holds pure functions, or functions that take the record they work on (`T`, the traffic; `P`, the power flow) and what else they need as arguments. None takes the `HouseCore` or reads its private fields.
- The state stays on the core, under the same names. ha-home-studio's panels read and write it (`CORE_NAMES` in `host-names.ts`), so a field that moves into an object of its own breaks the card.
- For the same reason a method listed in `CORE_NAMES` stays as a method, often of one line, and calls between methods still go through `this`.
- Imports go one way: `core.ts` imports the modules and no module imports `core.ts`.
- `esc` and `picSrc` are in `html.ts` and can still be imported from `core.ts`. Every name that goes into `innerHTML` passes through one of them.
- The moved code is still the card's JavaScript (`// @ts-nocheck`), so the type check does not catch a missing import there. Test by running it.

## What moved, in order

| Slice | File | What |
| --- | --- | --- |
| 1 | `html.ts`, `maths.ts`, `icons.ts` | escaping; `b2t`, `clamp01`, `smooth`; the icons and floor names |
| 1 | `roles.ts` | what an object is (`roleOf`), glass and screens. Owns one flag, `setNamesSayRole`: older models say roles by name |
| 1 | `floor-patterns.ts` | the patterns of floors, walls and roofs, drawn as textures |
| 1 | `graphics-prefs.ts` | the device's quality and the user's graphics choice |
| 2 | `site.ts`, `floor-faces.ts` | `siteFrom` and the house's outline; hidden faces dropped from the floors |
| 2 | `surface-shaders.ts`, `cutaway.ts` | the shader patches: snow, leaves, bark, glass, window glow; smart walls with the same rules in JS. The uniforms `YARD` and `COVER_GLOW` are shared by every viewer on a page, as before |
| 2 | `light-chunks.ts` | the changes to three.js's own shader chunks, made once when the module loads |
| 3 | `building-place.ts` | a detached building's place, and boxes in its own metres |
| 3 | `nav-map.ts`, `figure.ts` | game mode's walkable map and its figures |
| #993 | `ground-inside.ts` | whether the ground runs through a floor's rooms (a house below ground without a hole for it): only then does a walk indoors hide the ground |
| #992 | `steady-shadow.ts` | in first person the sun's shadow map stands on a grid of whole texels and moves 25 cm at a time, so shadow edges stand still while one walks |
| 3 | `soil.ts` | the earth round a basement, the shadow under the exploded view |
| 4 | `ground-map.ts`, `power-flow.ts` | map tiles and neighbours; the power flow's tubes and dots |
| #960 | `energy-flow.ts` | the whole power flow from an `EnergyPicture`: panels, inverter, battery and export, arrows, the panels' glow, the list. The core keeps `_power` and calls `apply`, `build` and `ready` |
| 5 | `garden-life.ts`, `flights.ts`, `traffic.ts`, `fireworks.ts` | smoke and fireflies; birds and the sleigh; street lamps and the passing car; rockets. The core hands them the view as `_outsideView()` |
| 5 | `snowman.ts`, `lightning.ts` | the snowman and the spot for it; a bolt's shape |
| #415 | `weather.ts` | the weather's numbers (cloud, rain, snow, fog by condition; what cloud does to the light; the grey sky), shared with the editor's Realistic view. Numbers only |
| #415 | `cover.ts`, `precip.ts` | which materials take snow, frost, wet and autumn and how they are painted; the rain's streaks, the snow's flakes and their fall. Shared with the editor's Realistic view |
| 6 | `christmas.ts` | the wreath, the eaves' bulbs, the windows' stars and candles. When they show is still the core's |

## What stays in core.ts, and why

- **Loading and setup** (`_start`, `_setupModel`, `_setupWeather`, `_surround`): long passes that fill the core's fields; `_setupModel` alone writes 44 (lamps, doors, rooms, layers). A move would return nearly the whole core. A next step could be to split `_setupModel` into passes inside the class first.
- **States** (`_applyStates`, layers, temperatures, batteries): they write to those same records and to the host's chips and labels. `test/capabilities.test.ts` also reads `_applyStates` from this file.
- **Light, weather and seasons** (`_lightSky`, `_paintGround`, `_applyWeather`, `_weatherFrame`, `setSeason`): sun, sky, ground and lamps are set together and share many fields.
- **Cutaway per frame, floors, exploded view and camera**: they write each other's fields (`_focusTo`, `_low3`, `_peelH`), so a cut there would only pass the core around.
- **Game mode's play** (`_setGame`, `_gameFrame`, `_gameWalls`): it takes over the camera, walls and floors and puts them back.
- **Pointer, keys, labels, the frame loop and quality**: they join everything above.
