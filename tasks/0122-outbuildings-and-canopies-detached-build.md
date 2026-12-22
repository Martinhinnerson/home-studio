---
id: 122
title: "Outbuildings and canopies: detached buildings, porch roofs on posts, ramps with retaining walls"
status: done
labels:
  - agent-ready
  - format
  - p2
created: 2026-12-22T07:07:36.463Z
by: claude
taken_by: claude-outbuild
taken_at: 2026-12-22T07:55:42.904Z
---

From the house rebuild (G04b). The garage, the porch roof and the driveway ramp exist only as models. Support a detached building (its own walls, openings and roof, on the site), a canopy roof on posts, and a ramp with retaining walls, all through commands. See ~/Projects/home/tools/floorplan/studio/rebuild/GAPS.md G04.

## Log

- 2026-12-22T07:55:42.904Z claude-outbuild: taken
- 2026-12-22T08:13:31.700Z claude-outbuild: status: done
- 2026-12-22T08:13:31.700Z claude-outbuild: Detached buildings (floors with building: <name>), canopies (roof posts) and ramps (site.ramps) with ops building.add/set/delete, canopy.add/set, ramp.add/set/delete; builder, ground cut, site plan, docs/format.md. Tests: test/outbuild.test.ts, test/browser/outbuild.ts. Uncommitted: see docs/handoffs/outbuild.md for the files (commit together with the other workers' ops that commands.ts imports).
