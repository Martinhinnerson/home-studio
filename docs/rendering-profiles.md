# Rendering profiles and budgets (#272, roadmap G0)

One definition, `src/viewer/profiles.ts`, says how good the 3D picture is. The shared viewer (the HA card and Studio's Render) reads it at mount, the CLI `preview` reads it for its iso renders, and `test/browser/profiles.ts` measures it. The viewer side of the API is in [viewer-contract.md](viewer-contract.md) (1.9 additions).

## Profiles

| | draft | studio | presentation |
|---|---|---|---|
| Use | agents, CLI, slow tablets | everyday view (the old `quality: high`) | stills, showing the house |
| Pixel ratio | fixed 1 | screen's, at most 2 | screen's, at most 2 |
| Pixel budget (drawing buffer) | 2 MP | 4 MP | 8 MP |
| Shadows | off | soft (PCF soft), 2048² | soft, 4096² |
| Antialias (MSAA) | off | on | on |
| SSAO (GTAO post-processing) | off | on | on |
| Texture anisotropy | 4 | 8 | 16 |
| Environment light (room PMREM) | off | on | on |
| Max frame rate | 30 | 60 | 60 |
| Materials | Lambert (cheap) | PBR | PBR |
| Deterministic | yes | no | no |

Old names keep working: `quality: low` is draft, `quality: high` (and Studio's Graphics Medium/High) is studio, `quality: auto` picks studio or draft by device (iPhone/iPad and Apple GPUs studio; Android, software and old mobile GPUs draft) and still lowers resolution, SSAO and shadows on its own while the frame rate stays under 20. `MountOptions.profile` (card config `profile:`) wins over `quality`. Host feature switches still apply on top (`features.ao: false` turns SSAO off in any profile).

## Shared camera

`CAMERA`: 25° vertical field of view on a landscape canvas, widened on narrow ones (`cameraFov(aspect)`, at most 70°), near 0.1 m, far 200 m, house metres with z up, azimuth clockwise from north, polar from straight up (as `CameraState`). The default 3/4 view looks from azimuth 197.75°, polar 37.67°: the direction of the editor's `focusBox`. `frameBox(min, max, aspect)` returns the orbit spec (`target`, `distance`, `azimuth`, `polar`) that just fits a box, so one spec frames the same in every host (`setCamera` in the viewer takes it as is).

## Fallback on constrained devices

1. **At start, from WebGL caps.** A profile whose shadow map is larger than `MAX_TEXTURE_SIZE`, or that needs SSAO without float or half-float colour render targets, steps down one profile at a time until it fits (`fitCaps`). This applies to every mount.
2. **From the first frames.** With `quality: auto` or `profileFallback: true`, the viewer draws 13 frames back to back after the house shows, skips 3 warm-up frames (shader compiles, texture uploads) and averages the gap of the other 10. Over 1.5x the profile's frame budget it steps down one profile (`firstFramesVerdict`): presentation keeps going with the 2048 shadow map, studio drops SSAO, shadows, environment light and extra pixels (materials stay PBR until the next start; with auto the device is remembered as slow).

Each step down logs `house viewer: rendering profile A -> B: <why>` (console info), emits a `profile` event and shows in `getProfile()` (`profile`, `requested`, `reason`, `firstFrameMs`, `firstFramesMs`).

## Budgets

Per profile, on the reference device below. These are the numbers a change must not break; the first-frames watch acts on 1.5x the frame budget.

| Budget | draft | studio | presentation |
|---|---|---|---|
| Frame time while moving | 33 ms (30 fps) | 33 ms | 50 ms |
| Time to first frame (mount → first frame drawn, warm) | 1.5 s | 2.5 s | 4 s |
| Memory (render targets + JS heap + model) | 100 MB | 500 MB | 700 MB |

Render-target memory is estimated by `targetMemoryMB(profile, w, h, pixelRatio)`: the drawing buffer (4x multisampled with antialias), shadow map, SSAO targets and environment. At 1280×800 CSS px that is 7.8 MB for draft (1x), 125 MB for studio at 1x and 384 MB at 2x, 488 MB for presentation at 2x. SSAO's multisampled half-float targets are most of it: on a 2x screen, studio at 1x pixel ratio fits a 4 GB tablet better than SSAO does.

## Measurements

`bun test/browser/profiles.ts` (suite `profiles`; `PROFILES_JSON=file` writes the raw numbers, `KEEP_PNG=dir` keeps the images). Device: Apple M2, headless Chrome with ANGLE Metal; viewer canvas 1280×800 CSS px at device pixel ratio 2; public example houses; fixed clock (2026-06-21 11:00 UTC), sun, weather and camera (outdoor, azimuth 200°, polar 55°). Each house and profile is mounted twice; the second mount is reported, the first's time to first frame is "cold". Run 2026-12-24.

| House | Profile | Cold TTFF ms | TTFF ms | First 10 frames ms | Orbit frame ms | Draw ms | JS heap MB | Targets MB (est.) | Geometries / textures | Pixel ratio |
|---|---|---|---|---|---|---|---|---|---|---|
| bungalow | draft | 393 | 436 | 33.3 | 16.9 | 8.5 | 76 | 7.8 | 264 / 12 | 1 |
| bungalow | studio | 686 | 814 | 23.3 | 31.7 | 47.1 | 39 | 384 | 265 / 21 | 1.98 |
| bungalow | presentation | 912 | 992 | 23.3 | 33.9 | 53.9 | 44 | 488 | 266 / 21 | 2 |
| small-villa | draft | 662 | 593 | 33.3 | 16.7 | 8.5 | 62 | 7.8 | 387 / 13 | 1 |
| small-villa | studio | 1069 | 979 | 28.3 | 35.0 | 54.6 | 34 | 384 | 396 / 22 | 1.98 |
| small-villa | presentation | 1182 | 1154 | 25.0 | 37.8 | 61.6 | 74 | 488 | 396 / 22 | 2 |

- **TTFF**: mount until the first frame is drawn (load, parse, scene set-up, first draw with its shader compiles). Ready alone takes 65–160 ms; the first draw is most of the rest.
- **First 10 frames**: the first-frames watch's average gap. Draft sits at its 30 fps cap.
- **Orbit frame**: the average gap of 60 animation frames while the camera turns 2° a frame (as a drag), so the frame-rate cap and the compositor are in it.
- **Draw**: one synchronous `draw` plus a one-pixel read-back (waits for the GPU), averaged over 20 views with the shadow map redrawn: the GPU cost of a moving frame. Studio is about 6x draft at 2x pixels; SSAO at 4 MP is most of it.
- **JS heap** is `performance.memory.usedJSHeapSize` after the orbit and varies with garbage collection by ±30 MB.

**Visual difference** between profiles (mean absolute RGB difference of the screenshots, % of full scale):

| House | draft–studio | studio–presentation | draft–presentation |
|---|---|---|---|
| bungalow | 8.43 | 0.19 | 8.42 |
| small-villa | 8.11 | 0.21 | 8.10 |

Draft against studio is the big step (shadows, SSAO, PBR, environment light). Presentation differs little from studio in a whole-house view; its finer shadow map and extra pixels show in close-ups and stills.

## Reproducible agent output

`home-studio preview` (iso) renders with `--profile draft` unless told otherwise: shadows off and a fixed pixel ratio of 1, so the same house gives the same PNG. `--profile studio` adds sun shadows; `presentation` also draws at 2x and scales down. The suite renders a public house twice in draft and checks the PNGs are byte-identical (393,633 bytes on the run above). The iso preview uses Studio's editor viewport, not the shared viewer, so only shadows and pixel ratio follow the profile there.

## Not yet

- Render's Graphics menu (`src/app/render-graphics.ts`) passes `profile` with `profileFallback`: Low is draft, Medium and High are studio (without and with SSAO), Presentation is presentation; it shows the profile in use and says when it was lowered. Studio's editor viewport (`src/app/viewport.ts`) keeps its own, lighter renderer set-up and shares only the pixel-ratio cap, the field of view and the framing (`frameBox`).
- `frameBox` is not yet used by the editor's `focusBox` or the CLI framing (same maths, separate code).
- Memory budgets are checked by measurement, not enforced at run time; no budget yet for a phone-sized device.
