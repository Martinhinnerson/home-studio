---
id: 1
title: "Kitchen tiles: should a wall finish support a height band?"
status: done
labels:
  - needs-owner
  - question
  - house
created: 2026-12-20T21:55:51.851Z
by: claude
---

Today the tiles above the counter (from 0.91 m) are inside the counter model, against the rule that finish is a wall property. A finish band feature is being built (model worker). Decide: move the tiles to the walls once it lands?

## Log

- 2026-12-21T02:17:22.524Z claude: Finish bands now exist (e.g. finish: {n: ['#fff', {material: wall_tiles, z: [0.91, 1.5], offset: 1.0, width: 2.0}]}). The kitchen tiles can become bands on the walls whenever the owner wants.
- 2026-12-21T07:08:51.208Z owner: yes
- 2026-12-21T07:19:44.591Z claude-house: Done. The kitchen's subway tiles are now finish bands on the two kitchen walls (material kakel, like wall_tiles, the old colour): north wall's inside from 0.91 to 1.5 m, from the west corner to the window; west wall's inside from 0.91 to 1.5 m, from the window to the north corner. The tiles were a separate primitive (material Kakel) in the counter model: models/kok-bankar.glb was rewritten without it (its size z 1.25 -> 1.163, the model's new top), and the 'Kakel övre' entry and models/kakel-ovre.glb (the tiles above the cut) are gone. check --strict ok; twin.json carries the bands. Before/after images: scratchpad house-answers/1-before.png, 1-after.png.
- 2026-12-21T07:19:44.633Z claude-house: status: done
