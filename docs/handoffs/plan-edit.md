# plan-edit worker (P05, P06, P07, G06, tasks #7/#18) — DONE, uncommitted
- Files: src/app/{plan-pick,plan-dims}.ts (new), main.ts, tools.ts, viewport.ts, overlay.ts, plan-items.ts (itemFootprint),
  editor.ts (planPick, selectionFromPlan; pickSelection uses plan geometry in the drawing), index.html (Layers menu,
  frame title), style.css; tests test/plan-pick.test.ts, test/plan-dims.test.ts, test/browser/editor.ts (planPicking,
  planDims, cameraState, lowerFloors).
- P05/P06: geometric plan picks (6 px tol, handles, pick-first layer, opening before wall, rooms as background, hidden
  layers never), Layers menu; select/move/paint/openings use them in the drawing.
- P07: selected wall centre/clear lengths, opening chain, parallel offsets, scale bar, label culling; measure chain.
- G06: F fits current floor, Shift+F selection, Home whole house; focusItem kept for preview --focus.
- #7/#18: floors below the viewed one show whole walls. Both closed in tasks/.
- Verified 2026-12-21: bun test 1154 pass; test:browser all pass; typecheck errors only in src/export/ifc.ts (not mine).
