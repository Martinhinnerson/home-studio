# #53 and #54 — complete
- #53 ports ink and paper, jambs and fine window lines, dashed door swings and styled room and dimension labels. Plan SVG and CLI preview share styling and label markup.
- #54 draws metric grid levels with derivative-based pixel fade across plan and floor views, plus edge fade and depth occlusion in 3D. A snap step of off removes only its fine grid layer. Grid rendering does not intercept picking.
- Corrected pixel-ratio scaling, spacing readout, and wall-layer CSS so hiding walls preserves independently visible windows.
- Checks: focused tests (20 pass), typecheck, git diff --check, and full browser suite including shader-console regression (all pass through DPR 2). Full suite in sandbox had 5 environmental failures from denied localhost listen and uv cache write.
- Group #53: plan-style, plan-items, plan-walls, plan, overlay, render-plan, test/plan-walls, test/export-drawing and plan-specific style.css hunks. #54: grid, viewport, test/app-grid, test/browser/editor and main.ts grid-step handler.
- Shared work: plan.ts also receives #38 hooks, style.css EOF belongs to #65, main.ts may contain other tasks. Lead owns commits and task status. Next: lead can checkpoint the verified changes, coordinating shared file hunks.
