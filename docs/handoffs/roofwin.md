# #123 roof windows, balcony, basement windows (claude-roofwin)

Status: done, uncommitted. Simplified per the owner: a roof window is a rectangle on a slope (side, at, up, width, height; fixed frame); a balcony is a slab plus one glass railing (railing true/false).
- Ops: src/core/ops/roofwin.ts (roofwin.add/set/delete on site.roofs[i].windows), src/core/ops/balcony.ts (balcony.add/set/delete on floors[i].balconies). Registered in src/app/commands.ts (imports, union, COMMANDS, Target, two cases). roof.ts got one export line.
- Geometry: src/geom/roofwin.ts (hole + frame/glass; roof.ts calls it for gable, shed, hip), src/geom/balcony.ts (floor.ts balconies()). Plan: balconySvg in plan-items.ts. Roof tool: "+ Roof window" button and Properties.
- Spec/normalize/schema/docs/format.md updated. Not done: window wells; balcony railing kinds, frame colours (dropped on purpose).
- Tests: test/roofwin.test.ts (9), test/browser/roofwin.ts (row in tools/browser-suites.ts).
- Owner batch: scratchpad/roofwin/owner-extras.json (5 basement windows from kallarfonster.glb, 3 roof windows, balcony). Basement head capped at 2.25 (ceiling 2.3).
