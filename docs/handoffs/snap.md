# snap — G03 snap candidate ranking (worker) — COMPLETE
- Goal: pure ranked snap API in src/app/snap.ts; existing exports untouched (additions appended).
- Files: src/app/snap.ts (appended), test/app-snap-rank.test.ts (24 tests). No other src/app file touched.
- API: buildSnapContext({walls, rooms, items, grid, gridOrigin}), snapCandidates(p, ctx, opts), bestSnap, snapKey,
  nearestGridNode, footprintCorners, wallLinesFromWalls(Wall[]) (via analyzeWalls). Kinds/order: SNAP_KIND_ORDER.
- Rules: kind order beats distance; then distance (1 µm), target, detail, x, y. Grid always offered (not tolerance-gated).
  Hysteresis: `previous` stays valid tolerance+hysteresis out and wins a near tie in its own kind. Zero-length ignored.
- Intersections: computed from wall centre lines in buildSnapContext (L corners left to endpoint class).
- Verified: bun test test/app-snap-rank.test.ts (24 pass); typecheck clean; full bun test: 1 unrelated failure
  (test/cli-edit-preview.test.ts "invalid combinations…", not mine).
- G04 next: build ctx per floor/drag, pass tolerance = px/scale, `exclude` the dragged id, `anchor` = last draft point,
  `previous` = last result; free modifier => skip call; grid off => enabled.grid=false.
