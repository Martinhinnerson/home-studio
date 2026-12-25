# 603 slice 2 (twin.json and Render) — code final; the layers suite is not green here

Branch 603-claude-viewer, not committed. Design: docs/design/buildings.md; contract: docs/viewer-contract.md (1.12.0).

twin.json: `floors[k].frame` added, positions stay the building's own; `site.outdoor_center` takes framed floors on the site;
a framed roof is never the rain roof. Viewer: `src/viewer/frames.ts` (`siteTwin` turns points once); in core.ts a framed
floor's root stays on the site and a group inside it carries the frame; walls stay own rectangles (cut shader boxes turn).

Tests: test/building-frame-viewer.test.ts (rewritten numbers against a frame), test/browser/building-angle-view.ts.

Left out on a framed floor: the card's wall edits, Advent stars and candles, window light on the ground. The card's room
mode gets upright boxes (slightly large). Not slice 2, still in the building's own directions: Render's "Direct sun by
window" (core/sun-study.ts, slice 4). Saved views given to `setView` are read as site coordinates.
Seen on the way, not from #603: twin.walls gives a wall at an angle a rectangle in the wall's own frame.

Next: layers failed twice on a loaded computer (screenshot timeout, then its 240 s deadline; no baseline run); parity passed. Then commit and land with slices 1 and 3.
