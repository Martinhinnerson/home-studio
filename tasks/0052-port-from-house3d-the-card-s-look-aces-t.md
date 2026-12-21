---
id: 52
title: "Port from house3d: the card's look (ACES tone mapping, room environment, lights, 25° fov)"
status: done
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.459Z
by: claude-audit
taken_by: claude-look
taken_at: 2026-12-21T12:17:31.169Z
---

house-3d-card.js:1461-1520, 3890-3910: ACESFilmic, exposure 1, RoomEnvironment PMREM(0.04) with environmentIntensity 0.18, Hemisphere(0xdfeaff,0x8a8478,0.9), sun 0xfff2e0 x3 shadow 2048 bias -0.0005 normalBias 0.03, camera fov 25. HS viewport.ts:76-97 has none of these (flat 1.85 hemisphere, fov 45). Pure rendering, retune intensities against screenshots; see docs/house3d-reuse.md section 3. Owner finds the old editor looks good.

## Log

- 2026-12-21T12:17:31.169Z claude-look: taken
- 2026-12-21T12:26:41.891Z claude-look: status: done
- 2026-12-21T12:26:41.891Z claude-look: src/app/look.ts + small hooks in viewport.ts; screenshots in scratchpad/look; notes docs/handoffs/look.md
