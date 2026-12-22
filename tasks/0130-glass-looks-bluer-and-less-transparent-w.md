---
id: 130
title: Glass looks bluer and less transparent with ambient occlusion on
status: done
labels:
  - agent-ready
  - editor
  - p3
created: 2026-12-22T07:15:59.725Z
by: claude
taken_by: claude-glassao
taken_at: 2026-12-22T14:51:50.397Z
---

Follow-up to #56: with AO on, transparent surfaces (windows, glass doors, shower glass) render slightly more opaque and blue than with AO off; see small-villa ground floor. Transparent materials probably go through the AO render target; render them after the AO composite, or exclude them from the normal pass.

## Log

- 2026-12-22T12:02:26.676Z codex: taken
- 2026-12-22T12:02:50.341Z codex: Investigated transparent compositing. AO blends glass into linear render target before OutputPass. Reproduce in Chrome and compare to default blend before changing the pipeline. No code change.
- 2026-12-22T12:02:50.370Z codex: status: open
- 2026-12-22T14:51:50.397Z claude-glassao: taken
- 2026-12-22T14:55:03.686Z claude-glassao: status: done
- 2026-12-22T14:55:03.686Z claude-glassao: Cause: AO blended transparent materials into the linear half-float target (before OutputPass), so glass blended in linear light instead of the screen's encoded blending: more opaque and bluer. Fix in src/app/viewport.ts draw(): transparent materials stay out of the AO render (colorWrite off, still cast shadows); after the composite they are drawn to the screen over a depth-only pass of the opaque scene. Test: glass pane check in test/browser/ao.ts (fails before, passes after). Not committed.
