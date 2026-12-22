---
id: 99
title: Select color scales from vendors like e.g. jotun
status: taken
labels:
  - idea
created: 2026-12-21T18:39:15.138Z
by: owner
taken_by: claude-palettes
taken_at: 2026-12-22T15:00:40.198Z
context:
  house: Hemma
  view: floor
  floor: ground
  selection: floors.1.walls.14
  camera:
    position:
      - 2.944
      - 5.524
      - -4.067
    target:
      - 9.227
      - 0.083
      - -7.159
---

When selecting colors for paint, it would be nice if we could load the color paletts used by vendors. 
E.g. we have color from jotun and they have names like "form", "vågskum", "kalk" etc.

## Log

- 2026-12-22T15:00:40.198Z claude-palettes: taken
- 2026-12-22T15:05:11.770Z claude-palettes: Investigation done: docs/paint-palettes.md. No maker licenses redistribution (Jotun terms: personal non-commercial use only; EU database right applies; NCS notations/RGB conversions belong to NCS Colour AB), so recommend bring-your-own palettes in ~/.config/home-studio/palettes/<vendor>.json via a CLI importer, and paint: {vendor, code, name} on house materials with color kept as the hex fallback. Tasks #184-#190 (agent-ready, paint), owner questions #191. Left open for the owner.
