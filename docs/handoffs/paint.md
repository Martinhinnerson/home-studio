# Paint — task #47 (claude-paint) — done
- Paint now paints one face segment: the part of the clicked face between the walls meeting it (T-stems on that side, crossings), clipped to the wall's ends; as a full-height finish band. Whole face → plain `finish` as before.
- Alt-click or "Whole wall line" (Paint panel) = whole face. Sampling moved to Shift-click (Alt still samples floors/items). Hover outlines the segment and tags "this part · N m".
- Pure: src/geom/face-segment.ts (faceCuts/faceSegments/faceSegmentAt/sideNormal), src/geom/face-paint.ts (paintFace: replace, clip, merge, drop base-equal bands, tiles stay over paint).
- Op: `wall.paint {wall, side, material, at?}` in src/core/edit-ops.ts (paintWall) + src/app/commands.ts. One undo step via Tool.commit.
- Format: a band with `width` alone now runs from the wall's start (src/core/normalize.ts, docs/format.md), so a segment at the `from` end covers the extended end too.
- PaintTool moved from src/app/tools.ts to src/app/tool-paint.ts (re-exported from tools.ts).
- Plan view shows no finishes, so nothing to draw there. Builder already cuts faces at band edges (verified by test/model-paint-segments.test.ts).
- Tests: test/face-segment.test.ts, test/app-commands-paint.test.ts, test/model-paint-segments.test.ts, paintSegments() in test/browser/tools.ts (bungalow hall vs kitchen). typecheck, test:tools, test:browser pass; bun test: only furniture.test.ts failures from another worker's in-progress tests.
