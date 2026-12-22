---
id: 114
title: Larger terrain editor feature
status: done
labels:
  - idea
created: 2026-12-21T21:06:36.590Z
by: owner
taken_by: claude-terrain
taken_at: 2026-12-22T08:33:21.370Z
---

I want it to be possible to model terrain more advanced. Slopes, terrain lines etc. This also means houses need to be able to be placed on certain heights in the terrain. Research for example how live home 3d does terrain editor.
This is a low prio task and needs to be properly reserached and broken down before starting.

## Log

- 2026-12-22T08:33:21.370Z claude-terrain: taken
- 2026-12-22T08:37:40.865Z claude-terrain: Research and breakdown written to docs/terrain-plan.md (Live Home 3D, Chief/Home Designer, SketchUp Sandbox, Sweet Home 3D, Cedreo; current state; design: site.terrain with plot corner heights + spot points + contour lines (closed = flat pad) as a TIN, heights above site.grade, flat by default; 11 tasks, 1-2 minimal first step; 8 open questions). Not filed as tasks and not closed: waiting for the owner's decision.
- 2026-12-22T08:45:14.832Z claude-terrain: Owner answered the open questions; docs/terrain-plan.md revised (decisions in section 5, smooth surface = continuous-curvature spline in tension on a grid, contour lines in the first step, pools/retaining walls/import added, slope continues past the plot in the card). Breakdown filed as tasks (label terrain): #151 format+contours+solver (p2), #152 sloped ground mesh (p2), #153 plan contours, #154 Site tools, #155 garden follows ground, #156 ramps, #157 3D picking, #158 buildings and ground, #159 card, #160 retaining walls, #161 pools, #162 elevation import, #163 docs+example. #114 stays open as the umbrella.
- 2026-12-22T15:01:47.118Z claude: status: done
- 2026-12-22T15:01:47.118Z claude: Investigation done: docs/terrain-plan.md; follow-ups #151-#163, #175-#181 all done.
