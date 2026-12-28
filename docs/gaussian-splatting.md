# Gaussian splatting: what it could do for Home Studio (#833)

**Is it related to augmented reality inspection (#324)?** Only loosely. A splat is a photo-real 3D picture of a place; augmented reality needs to know where the phone is and what to draw. A splat can help with the first in research, but #324 does not need one.

**Can it map a room or a floor?** Not by itself. It shows a room very well but holds no walls, doors or lengths, and its size is arbitrary unless something else gives the scale. For a floor plan, use RoomPlan and a tape measure. A splat cut open and seen from above can be a good picture to trace and check against.

Research of 2026-12-28. Nothing here is decided, and nothing was installed, captured or measured. *Source* is what a source says; *My conclusion* is mine.

## What a splat is

*Source:* A scene is stored as a large number of coloured, see-through ellipsoids instead of a mesh. Each has a position, size, rotation, opacity and a colour that can change with the viewing angle. The light of the capture is baked in: lamps in the scene do not change it, it casts no proper shadow, and it has no surface to collide with ([Apple, RealityKit sample](https://developer.apple.com/documentation/visionos/rendering-gaussian-splats-with-realitykit), iOS 27, 2026).

*My conclusion:* It is closer to a photograph than to a drawing. Nothing in it says "wall", and what was not photographed is missing or invented. It cannot follow a wall you move, or Home Assistant's lamps. Large white walls, common in homes, are its weak spot: with little texture, plain splatting is incomplete and noisy there ([GaussianRoom](https://arxiv.org/html/2405.19671v2), 2024).

## Scale and accuracy

Photos alone give no scale. The phone's motion tracking, its LiDAR, or one known length does.

| What was measured | Result | Source |
|---|---|---|
| Scale guessed from photos, five rooms with taped ceilings | 27 % wrong by a floor-to-ceiling rule, 35–71 % by depth models | [METRIC-GS](https://arxiv.org/abs/2611.06020), preprint, Nov 2026 |
| Phone tracking (ARKit) **with** LiDAR | scale within ±0.8 % over 11 sessions | [A developer on Apple's forum](https://developer.apple.com/forums/thread/854079), Oct 2026; one person's test |
| Phone tracking **without** LiDAR | 2–3 % short on average, ±2 % more between sessions | same |
| A room as a splat, against a reference scan | spread of 71 mm; 25 mm after filtering and rescaling. One 16.71 m wall was 28 mm off | [Bartels et al., ITcon 31](https://arxiv.org/pdf/2612.07166), Nov 2026 |
| A façade, iPhone 15 Pro Max photos, 462 pictures | mean 3.3 mm, but points over 7 mm off were left out first. The authors: "not suitable for strict metrological purposes" | same |
| Indoor research sets, average surface error | plain splatting 11–13 cm; the best method that favours flat surfaces about 4 cm | [PlanarGS](https://arxiv.org/html/2510.23930v1), Oct 2025 |
| Buildings outdoors, splat from phone LiDAR | 6–7 cm mean distance to a laser scan (one building) | [McNally et al., ISPRS](https://isprs-annals.copernicus.org/articles/XI-M-1-2026/31/2026/), Jul 2026 |

*My conclusion:*

- With scale set from a taped length, expect a few centimetres over a room at best. ±0.8 % is 4 cm on 5 m. That checks a plan ("this door is 20 cm off"); it does not measure a kitchen.
- The good figures come after cleaning and fitting to a laser scan, which a home user does not have.
- One taped length sets the scale but does not show bending or drift. A second one, across the room, does.
- Printed markers of known size should also give scale. I found no published error for that at home.
- By the project's own rule, anything read off a splat is `guessed`. It never overwrites a `confirmed` measurement.

## Compared with the other ways to get a floor plan

| | Gives | For a plan | Published accuracy |
|---|---|---|---|
| **RoomPlan** (LiDAR iPhone or iPad) | walls, doors, windows, large furniture, as sizes | best; Home Studio reads its JSON already | finds walls and windows with 95 % precision and recall, doors 90 % ([Apple](https://machinelearning.apple.com/research/roomplan), 2022). That counts found things, not centimetres |
| **LiDAR mesh or point cloud** | surfaces in metres, no names | needs wall finding | iPhone 12 Pro Max against a laser scanner in a room: 18 cm RMSE, worst 58 cm ([Nuha et al.](https://doi.org/10.3846/gac.2026.25678), 2026) |
| **Photogrammetry** | textured mesh, no scale from photos alone | needs wall finding; weak on blank walls | good on textured things; no home figure found |
| **Splat** | the look | needs wall finding; the noisiest surfaces | see above |
| **Tape or laser measure** | one length | the truth | millimetres |

*Source:* RoomPlan suits rooms up to 15 × 15 m and 3.6 m high, and homes on one floor up to about 186 m² ([Apple 2022](https://machinelearning.apple.com/research/roomplan), [WWDC23](https://developer.apple.com/videos/play/wwdc2023/10192/)). A thesis comparing it with models made from laser scans in three offices found good overall agreement, but wrong wall heights where the ceiling was hard to see, and windows close together run into one ([Iliopoulos, TU Delft](https://repository.tudelft.nl/record/uuid:1954f6ce-686c-4686-80d1-37f26ee22d8e), Jan 2026).

*My conclusion:* RoomPlan and a splat complement each other: one gives the walls, the other shows what they look like. I found no controlled study of RoomPlan's wall lengths in centimetres, only posts that contradict each other.

## Getting walls out of a splat

*Source:* One 2026 study turned a splat of one room into a building model (IFC). Five automatic ways to find the walls "proved unreliable" on splat data, so people did it by hand, about an hour a room. Filling gaps closed the window openings again, and the result's accuracy was not checked ([ITcon](https://arxiv.org/pdf/2612.07166), section 4.3). [PlanarGS](https://arxiv.org/html/2510.23930v1) gets flatter walls out of photos, but gives surfaces, not a plan. A Singapore group reports about 1.5 cm in nine rooms, but starts from a laser scanner; the splat is only the look on top ([NTU](https://www.ntu.edu.sg/mae/news-events/news/detail/digital-twins-of-real-rooms--in-an-hour-instead-of-weeks), 23 Dec 2026).

*My conclusion:* I found no tool, free or paid, that turns a home splat into dependable walls. This is research, not something to build on.

## Capturing with a phone, and who sees it

| Where the work is done | Examples | Private? |
|---|---|---|
| On the phone | [Scantic](https://digitalproduction.com/2026/08/20/gaussian-splats-on-the-iphone/) (Aug 2026): works offline, no account, exports PLY. [Scaniverse](https://apps.apple.com/us/app/scaniverse-3d-scanner/id1541433223) (5.2.10, Dec 2026): its "Classic" mode works on the phone; other modes use the cloud | yes, if you do not share. Scaniverse's label lists exact location and user content linked to you |
| On a Mac with Apple silicon | [msplat](https://github.com/rayanht/msplat) (Apache 2.0): its author reports about 70 s for a test scene on an M4 Max. [Brush](https://github.com/ArthurBrussee/brush) (Apache 2.0). [OpenSplat](https://github.com/pierotofy/OpenSplat) (AGPL) | yes |
| In a cloud | Polycam ([a comparison](https://www.skyebrowse.com/news/posts/polycam-vs-scaniverse), Jul 2026), Scaniverse's newer modes | the whole home is uploaded |

A Mac trainer also needs to know where each photo was taken. That comes from an app that saves the phone's positions, or from [COLMAP](https://github.com/colmap/colmap) (BSD).

*Source:* Trained splats can hold faces, documents and screens. Removing an object can leave traces that software still recognises, even when people see nothing ([Remove360](https://arxiv.org/html/2508.11431v1), Aug 2025).

*My conclusion:* A splat of a home shows belongings, locks, alarm panels, papers and photos of the family, from every side. Treat it like a filmed tour of the house: made and kept on your own devices, never published by default. Deleting things from it is not safe redaction; tidy the room before the capture.

## Files and sizes

| Format | Size | Notes |
|---|---|---|
| `.ply` | about [232 bytes a splat](https://radiancefields.com/shrinking-3dgs-file-size), so about 230 MB a million | lossless; what tools exchange; no fixed standard |
| `.spz` | [about a tenth of PLY](https://github.com/nianticlabs/spz), so about 23 MB a million | MIT; Scaniverse exports it |
| `.sog` | [15–20 times smaller than PLY](https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/), so about 12–16 MB a million | for the web |
| `.splat`, `.ksplat` | between | older viewers' own formats; avoid for storing |
| glTF, `KHR_gaussian_splatting` | like PLY | [listed by Khronos as ratified](https://github.com/KhronosGroup/glTF/blob/main/extensions/README.md). No compression of its own; a program without it shows points |
| USD | not found | a splat type exists; Apple's iOS 27 sample reads it |

The sizes a million are my arithmetic from the ratios. The number of splats in a room varies; one to three million is my working guess. A secondary source calls an SPZ compression add-on for glTF a draft; it is not in Khronos's list.

## Showing it in the browser

- [Spark](https://github.com/sparkjsdev/spark) (MIT, 2.5.0) draws splats inside a three.js scene together with ordinary models, and reads PLY, SPZ, SPLAT, KSPLAT and SOG. Its [advice](https://sparkjs.dev/docs/performance/): 1–3 million splats on an iPhone, 1–2 million on an Android phone. **It needs three.js 0.180 or later; Home Studio is on 0.170.** The package is 17 MB unpacked.
- [GaussianSplats3D](https://github.com/mkkellogg/GaussianSplats3D) (MIT) is no longer developed and points to Spark.
- [SuperSplat](https://developer.playcanvas.com/user-manual/supersplat/editor/) (MIT) is an editor in the browser. It says nothing is uploaded until you publish; a published splat can be opened by anyone with the link.
- Watch the licence of the original research code: [Inria's](https://github.com/graphdeco-inria/gaussian-splatting/blob/main/LICENSE.md) allows no commercial use without consent, and other tools may contain parts of it.

*Source:* On an iPhone 13 Pro Max, PlayCanvas measured 38 frames a second with one million splats and 20 with four million in WebGL 2, about twice that in WebGPU ([PlayCanvas](https://blog.playcanvas.com/new-in-supersplat-webgpu-and-streaming-bring-huge-performance-wins), Jun 2026).

*My conclusion:* Fine on a computer and a recent phone. I found no figure for a wall tablet; a cheap one that already works to draw the house will probably struggle. A splat does not belong in the Home Assistant card.

## How it relates to augmented reality

| Part of #324 | Needs a splat? | What does it today |
|---|---|---|
| Knowing where the phone is | no | ARKit tracking; a saved [world map](https://developer.apple.com/documentation/arkit/arworldmap) finds the place again. Finding it from a splat is research ([example](https://arxiv.org/html/2502.13803v1), 2025) |
| Drawing pipes over the camera picture | no | Home Studio's own model |
| Hiding what is behind a wall | no; a splat has no surface | the model's walls, or a LiDAR mesh |
| Looking at the room when you are elsewhere | **yes** | a splat, or ordinary photos |

What works on an iPhone today:

- **Safari:** no web AR session. A WebKit engineer wrote in 2026 that "[WebXR isn't supported on iOS devices](https://bugs.webkit.org/show_bug.cgi?id=309550)", and I found nothing newer in the notes for Safari 27 or 27.3. Showing a splat in a page, as any 3D view, does work.
- **Quick Look and Safari's `<model>`:** good for placing an ordinary USDZ model in the room. I found no Apple statement that either shows splats on an iPhone.
- **An app of our own:** iOS 27's RealityKit draws splats ([GaussianSplatComponent](https://developer.apple.com/documentation/realitykit/gaussiansplatcomponent)), with a limit on their number that Apple does not state there. ARKit and RoomPlan need an app too.

*My conclusion:* What #324 lacks on an iPhone is an app, not a splat. Its first step, lining up one still photo by hand (J5), needs neither.

## What Home Studio could use it for, best first

Effort is my rough judgement: S, M or L.

| # | Use | Value | Effort | Needs |
|---|---|---|---|---|
| 1 | **A slice from above as an underlay.** Cut the splat about 1.2 m over the floor, look straight down, save a picture, trace and check the plan against it | good for odd corners, fixed furniture and pipes | none: a picture works as an underlay now | nothing |
| 2 | **Before a wall is closed.** Capture pipes and wires, to look at later from any angle | high; the chance comes once | none to start; S to link a capture to a hidden run | the original photos, kept; a private file link |
| 3 | **Before and after** a renovation | nice to have | S beside each other, M in the same view | two captures lined up |
| 4 | **The splat in the editor's 3D view**, lined up with the plan, faded in and out | good for finding mistakes; impressive | M to L | three.js 0.180+, Spark, a tool to line it up |
| 5 | **Our own capture app**: RoomPlan and photos in one go, so walls and picture share one position and scale | highest quality | L, and an app to look after | [iOS 17's shared session](https://developer.apple.com/videos/play/wwdc2023/10192/) allows it in principle |

For use 2, keep the **photos** as the record and the splat as a convenience: photos can be trained again with better tools and opened in thirty years. Put a tape measure or a ruler in some of them.

### If use 4 were built

- **House file:** a reference like the underlay's: file, position, turn, *scale*, floor, date, and how the scale was found. The current scan alignment turns and moves but does not scale. A drafting aid only: never in the GLB, IFC or printed drawings.
- **File:** one compact file (SPZ) next to the house, never inside the YAML. Saving a file through the local server stops at 64 MB and versions skip files over 100 MB, so a raw PLY of a room does not fit, but one to two million splats in SPZ should.
- **Archives:** "For myself" says the size and asks. **"For someone else" always leaves it out**, says so, and gives no option to clean it instead.
- **Home Assistant and the published site:** never sent.
- **Loading:** Spark only when a splat is opened, as the PDF reader is now.

## What not to do

- Do not find walls or measurements automatically from splats.
- Do not replace RoomPlan import, or mark anything from a splat as confirmed.
- Do not send captures to a cloud from Home Studio, or run a trainer inside the editor.
- Do not put splats in the Home Assistant card, or in the pictures from Render: the baked-in light would not match.
- Do not move to a new three.js for this alone.
- Do not make #324 wait for splats.

## Recommendation

Build nothing yet. Use 1 can be tried with free tools and no code, and it answers what the papers do not: is a phone splat of an ordinary room, with its white walls, good enough to check a plan against?

**The smallest first test: one room**

1. Tidy away anything private. Pick a room already in Home Studio. Tape two lengths: one wall, and one across the room. Write them down.
2. Turn on all lamps. Capture the room with an app that works on the phone (Scantic, or Scaniverse in Classic mode), walking slowly along the walls and then across. Do not share or publish. Export PLY or SPZ.
3. Open the file in the [SuperSplat editor](https://superspl.at/editor) on a computer; do not press Publish. Use **Measure** on the first length and set its true value.
4. Measure the second length. **This is the result:** how far off is it?
5. Choose the view from straight above, delete everything over about 1.2 m, and take a screenshot.
6. In Home Studio: Plan view, More → Underlay → **Add image…**, set the scale from the first length, and look at how the walls lie.
7. If the phone has LiDAR, scan the same room with RoomPlan and compare.

| Outcome | Then |
|---|---|
| Second length within 3 cm and the walls' edges clear in the slice | use 4 is worth an estimate; use 1 deserves a page in the guide |
| 3 to 10 cm off, but the slice is useful to look at | keep to use 1 and 2, build nothing |
| Worse, or the walls are a haze | stop; RoomPlan and photos are enough |

The limits are my suggestion, chosen because a scan's walls count as "the same" in Home Studio within 5 cm.

## What would change my mind

- **Towards building:** a good first test; three.js 0.180 or later arriving for other reasons; Home Studio getting an iPhone app; a tool that gives walls from a phone splat within 2 cm in several homes, measured by others; web AR in Safari on the iPhone.
- **Away from it:** the test takes an evening for each room; the capture apps start requiring a cloud; the slice shows nothing that RoomPlan and six photos do not.
