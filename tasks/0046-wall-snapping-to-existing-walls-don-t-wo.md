---
id: 46
title: Wall snapping to existing walls don't work very well
status: done
labels:
  - bug
created: 2026-12-21T08:08:13.389Z
by: owner
anchor:
  floor: ground
  point:
    - 6.763
    - 7.874
    - 0
  target: ground.rooms[2]
sketch: files/46-sketch.json
taken_by: claude-tools3
taken_at: 2026-12-21T12:14:19.335Z
context:
  house: bungalow
  view: plan
  floor: ground
  selection: floors.1.walls.10
  camera:
    position:
      - 6.706
      - 100
      - -7.2
    target:
      - 6.706
      - 0
      - -7.2
---

It mostly snaps to the grid outside the existing wall

## Log

- 2026-12-21T08:08:13.393Z owner: screenshot: files/46-1.png
- 2026-12-21T12:14:19.335Z claude-tools3: taken
- 2026-12-21T12:26:22.985Z claude-tools3: status: done
- 2026-12-21T12:26:22.985Z claude-tools3: Causes: the ranked snap (bestSnap) offered no centre-line candidate, only the two faces at ±t/2, so a click on a wall's centre snapped to a face (the screenshot's half-thickness offset) or, zoomed in where 12 px < t/2, to the grid; in 3D the point was the ray's floor hit, behind the wall's top; and an end on a face stops short (no join). Fixes: snap.ts kind on-wall-line ranked with faces (nearer wins), inside a wall body the reach is at least t/4, perpendicular along the normal of the wall the segment starts on (and its crossing with other walls), tool-base pointerPoint uses the wall hit in 3D and tolAt scales the reach at the point, tool-walls endToCentre moves a face end of a crossing segment to the centre line so it joins. Tests: test/snap-walls.test.ts, test/browser/tools-open.ts (plan, zoomed plan, 3D). Files: src/app/snap.ts, tool-base.ts, tool-walls.ts, tests.
