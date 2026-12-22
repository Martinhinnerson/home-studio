---
id: 130
title: Glass looks bluer and less transparent with ambient occlusion on
status: open
labels:
  - agent-ready
  - editor
  - p3
created: 2026-12-22T07:15:59.725Z
by: claude
---

Follow-up to #56: with AO on, transparent surfaces (windows, glass doors, shower glass) render slightly more opaque and blue than with AO off; see small-villa ground floor. Transparent materials probably go through the AO render target; render them after the AO composite, or exclude them from the normal pass.

## Log

