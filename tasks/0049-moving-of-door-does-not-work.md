---
id: 49
title: Moving of door does not work
status: done
labels:
  - bug
created: 2026-12-21T08:13:56.518Z
by: owner
taken_by: claude-tools3
taken_at: 2026-12-21T12:14:19.383Z
context:
  house: bungalow
  view: floor
  floor: ground
  selection: floors.1.walls.5.openings.2
  camera:
    position:
      - -0.432
      - 6.464
      - -0.244
    target:
      - 4.959
      - 0.269
      - -3.471
---

After selecting it just moves the camera when dragging.
In general placement tool for doors and windows are a bit strange. Look for improvements here.

## Log

- 2026-12-21T08:13:56.520Z owner: screenshot: files/49-1.png
- 2026-12-21T12:14:19.383Z claude-tools3: taken
- 2026-12-21T12:26:23.062Z claude-tools3: status: done
- 2026-12-21T12:26:23.062Z claude-tools3: Cause: Select's down() never took a drag (the camera got it) and Move only took items; the Openings tool slid by the floor point under the pointer, which in 3D is far behind the wall. Fix: new src/app/tool-opening-drag.ts (OpeningSlider) used by Select (drag the selected opening), Move (any opening) and Openings: follows the pointer's ray over the wall line (alongWallFromRay), near edge on the grid, pulled to the wall's middle, ghost with door swing on the face under the pointer, dimension lines, free wall either side and 'x m from the start · y m from the end'; one opening.move per drag. A door added in the Openings tool opens towards the side it was added from. Inspector: new tool-opening-presets.ts quick settings (types, width, height, sill, Centre on wall) hooked into panel.ts. The old HA card edit mode had no opening editing; reused its ideas of a minimum metre reach and faces flush with walls. Tests: test/opening-presets.test.ts, test/browser/tools-open.ts (plan and 3D slide, camera unchanged, presets, 3D ghost).
- 2026-12-21T12:26:26.499Z claude-tools3: Correction to the done note: from the old HA card I took only the approach (snap to the walls' lines and faces before the grid, an inside-the-wall reach instead of a pure pixel one). Its 'new wall's face flush with the walls around' offset was not implemented; a possible follow-up.
