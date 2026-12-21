---
id: 6
title: "Main roof: rebuild as a proper roof entry once roof features land"
status: done
labels:
  - house
  - idea
created: 2026-12-20T21:55:51.989Z
by: claude
---

The roof is a baked model because the format lacked eave/gable overhangs, barge boards and dormers. The model worker is adding them; then the house roof can become an editable entry (and site.rain can go).

## Log

- 2026-12-21T02:17:22.569Z claude: Roof features landed (eave/gable overhangs, fascia, barge, ridge cap, dormers, joins, gable_facade). The house roof can now be a proper entry.
- 2026-12-21T07:10:08.866Z owner: fix it
- 2026-12-21T12:16:09.914Z claude-house: Done. The main roof is a site.roofs entry 'Tak' (floor upper, gable, ridge x, rect = the outer walls, pitch 37.95 = the old slope 0.78, overhang eaves 0.45 / gables 0.3, fascia, barge and ridge cap in roof_metal, chimney 0.7x0.7 at the old place in the old brick colour, a gable dormer at the old place and width with its window), and the bay's flat roof is its own entry ('Burspråk tak', 0.2 m overhang, against the house, no gutters as before). models/tak.glb and models/gavelspetsar.glb and their entries are gone; the upper floor's ceiling is now just {knee: 0.85} (slope and dormer flat worked out from the roof; same ceiling extents as before). Same measurements: footprint with overhangs, ridge underside 7.02 m, eaves, dormer roof heights all within 2-10 cm of the old model. Changed on purpose: the doubled downpipes (two at each corner) and the dormer's doubled fascia board are gone (one set from the builder); the chimney top is 7.50 m instead of 7.77 m (the builder's rule, 0.7 m over the roof; there is no height key); the dormer's front stands 0.125 m back on the knee wall, so its window sill is 1.11 m instead of 1.05 m and the window is centred on the dormer (3 cm east of before). The three roof windows have no roofs feature, so they stay as a small model (models/takfonster.glb, cut out of the old roof model, exterior only). site.rain is dropped: twin.json's site.roof is now worked out from the entry (axis x, ridge 4.445, half 4.895, eave 3.199, slope 0.78, low 2.45 from the bay roof; before 4.45/4.9/3.2/0.78/2.6), which is what the card's rain reads. Code: the builder drew the gable triangles from the eaves even over a floor with knee walls, covering that floor's gable walls and their windows (the balcony door and the east and west windows here). Fixed in src/geom/roof.ts (gables start at the floor's height over a knee floor), test first in test/model-roofs.test.ts, note in docs/format.md; typecheck and the full bun test pass. In the editor's floor view the dormer's front above the knee wall is part of the roof (shown outside only), like the roof's gables. Images: house-answers/6-before-*.png and 6-after-*.png (sw, se, ne, nw, e-low, top, dormer, upper-ceil, upper-ceil-in).
- 2026-12-21T12:16:09.967Z claude-house: status: done
