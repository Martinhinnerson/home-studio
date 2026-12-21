---
id: 4
title: "Lamp lights: should each light sit at its fitting?"
status: done
labels:
  - needs-owner
  - question
  - house
created: 2026-12-20T21:55:51.934Z
by: claude
---

Today the reading lamp's light is 0.4 m from its fitting, the corner lamp's about 0.1 m.

## Log

- 2026-12-21T07:09:31.014Z owner: fix it.
- 2026-12-21T07:23:36.231Z claude-house: Done, in the house file (no code bug). A fitting that is a model (lamp: light.x on a furniture item) and its light (a lamps entry with mesh: false and points) are two entries with nothing linking them: the light is the lamps entry's points. The old ha-house3d file moved some fittings with place: moves (reading lamp -0.1/-0.4, corner lamp -0.02/+0.1, dining candle bridge 0/-0.07) and left their lights behind; the converter kept both as they were. Fixes: the two floor lamps were the builder's own floor-lamp fitting baked into a model, so they are now plain lamp entries (kind: floor, at: where the fittings stood): fitting and light come from one entry and move together; their models (lampa-laslampa.glb, lampa-hornlampa.glb) and furniture entries are gone. The candle bridge's light moved 0.07 m south onto it. The pond spot's light hung 0.6 m away over the pond; it now sits on the spot's head. Checked every other light against its fitting's glowing part in the built model: ceiling lights sit 0.13 m under their discs and wall/window lights 0.15-0.25 m in front of them, the builder's own convention for its lamp kinds, so they stay. Two up/down façade lights (entrance, terrace) have their up light 0.5 m above the fitting, apparently to light the façade above; left as is. check --strict and build ok. Images: house-answers/4-before.png, 4-after.png, 4-before-pool.png, 4-after-pool.png (red marks = light positions).
- 2026-12-21T07:23:36.275Z claude-house: status: done
