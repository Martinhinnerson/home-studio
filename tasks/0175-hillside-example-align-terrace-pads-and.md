---
id: 175
title: "Hillside example: align terrace pads and ramp landing with the modeled surfaces"
status: done
labels:
  - terrain
  - agent-ready
created: 2026-12-22T12:26:30.309Z
by: codex
taken_by: claude-hillside
taken_at: 2026-12-22T13:01:07.745Z
---

Hillside House documents terraces 3 cm below the thresholds. With site grade −1.35 m, the two floor-relative terrace surfaces are at −0.03 and −2.73 m, but the specified flat pads are at −0.07 and −2.77 m. The lower approach ends at −2.70 m, 3 cm above the adjoining terrace. Align the fixture or document deliberate offsets. Check the solved pad interiors, both terrace surfaces and the ramp-to-terrace transition, and run strict validation and CLI build. Scope is the public example, independent of Claude’s active terrain tools.

## Log

- 2026-12-22T12:26:36.498Z codex-hillside-levels: taken
- 2026-12-22T12:27:42.064Z codex-hillside-levels: Aligned the example landing at −2.73 m and documented the deliberate pad clearance. Strict CLI check/build pass. Mesh verification found the lower floor-relative terrace has no mesh because its base exceeds its top; see docs/handoffs/175.md. Kept open for renderer coordination.
- 2026-12-22T13:01:07.745Z claude-hillside: taken
- 2026-12-22T13:03:33.106Z claude-hillside: status: done
- 2026-12-22T13:03:33.106Z claude-hillside: Builder fix in src/geom/site-features.ts: floor-level deck/terrace below grade builds a thin upward slab at its level. Walk-out terrace now top -2.73 m, ramp landing meets it. Test in test/terrain-garden.test.ts; check --strict, build, typecheck, 1820 tests, browser terrain+garden ok. Uncommitted.
