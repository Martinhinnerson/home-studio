---
id: 5
title: "East gable balcony: is it one real balcony shown in two models?"
status: done
labels:
  - needs-owner
  - question
  - house
created: 2026-12-20T21:55:51.962Z
by: claude
---

The roof model has a white balcony and the upper floor a stone balcony with a glass railing in the same place.

## Log

- 2026-12-21T07:09:50.241Z owner: there is only one balcony
- 2026-12-21T12:16:00.597Z claude-house: Done: one balcony, the upper floor's (stone-tiled slab, glass railing). Evidence: no photo shows it and no Blender script history is left (ha-house3d's git has nothing on it; the old scripts survive only as line references in inventory.md). Both models describe the same balcony (x 10.97-12.17, y 3.04-5.71, floor at the upper floor's level, railing 1.0 m): the upper floor's from build_upper_floor.py:116, the roof's (white slab under it, an opaque board railing) added later in the roof script (build_ground_floor.py:419-500). The earliest render of the upper floor (out/upper.png, 2026-11-13) shows the tiled one with the glass railing, and a balcony belongs to the floor, not the roof, so I kept it. It is now an editable parts entry (slab in klinker_entre, three glass panes) instead of models/balkong.glb; the roof's balcony went with the roof model (#6). Owner: if the real railing is not glass, say so and it is one material change. Images: house-answers/5-before*.png, 5-after*.png.
- 2026-12-21T12:16:00.640Z claude-house: status: done
