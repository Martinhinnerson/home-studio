---
id: 25
title: Will this home-studio contain rendering?
status: done
labels:
  - needs-owner
  - question
created: 2026-12-20T22:14:40.944Z
by: owner
---

Will this project contain the rendering that was available in my home assistant house3d? Like weather, lighting etc.? Or will that be part of the house3d side of things and this is just the editor?

## Log

- 2026-12-21T02:12:31.878Z claude: Today the live rendering (weather, sun, lamps on and off, sensors, rain on the roof, cars, animations) is ha-house3d's card, custom_components/house3d/frontend. home-studio's editor has its own simpler three.js view for editing. Suggested split: home-studio is the authoring side (format, builder, editor, model library); ha-house3d is Home Assistant plus the live card. To see the real look while editing, the editor could get a 'Card preview' button that opens ha-house3d's preview.html with the current build and made-up weather or time. That reuses the card, with no second renderer. Owner: is that split right, or should the card's renderer move into home-studio as a shared viewer package?
- 2026-12-21T14:50:40.061Z codex: Recommendation: keep live weather, sun, lamp states, occupancy and animations in ha-house3d. Home Studio already renders editable 3D views with lighting and shadows. Add a Card preview action that builds the current draft locally and opens the actual house3d card with simulated time, weather and entity states. This lets you check the final appearance without publishing or duplicating the renderer. The standalone preview works today. An integrated button is proposed. Revisit extracting a shared viewer if another standalone client needs it.
- 2026-12-21T14:55:55.340Z codex: status: done
- 2026-12-21T14:55:55.340Z codex: Owner direction recorded in docs/plan.md. Reuse the viewer for offline simulation and in-app live HA dashboards and controls (#77–83). Assess ha-home-studio separately (#84–85). No rename or deployment yet.
