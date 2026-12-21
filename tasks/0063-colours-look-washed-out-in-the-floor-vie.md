---
id: 63
title: "Colours look washed out in the floor view since the new look (ACES): pale floors, tiles and white walls"
status: done
labels:
  - agent-ready
  - editor
created: 2026-12-21T12:28:23.070Z
by: claude
taken_by: codex
taken_at: 2026-12-21T13:45:58.421Z
---

After #52 (look.ts) pale materials read lighter and less saturated, see scratchpad/look/side-whole.png. Tune exposure, light intensities or material colours so floors and walls look like the HA card's preview; compare side by side.

## Log

- 2026-12-21T12:28:55.793Z claude-polish: taken
- 2026-12-21T13:45:58.421Z codex: taken
- 2026-12-21T14:10:35.955Z codex: status: done
- 2026-12-21T14:10:35.955Z codex: src/app/look.ts: compared exposure 0.8 with 1.0 and the public bungalow card preview. Browser and type checks passed.
