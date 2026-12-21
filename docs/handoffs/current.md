# Lead (Claude) — round 4: editor tools and menus, site, modelling follow-ups
- Owner direction: make home-studio a really good modelling program and editor; the owner's house is good enough for now. Never deploy, publish or edit a private house. The owner adds tasks in tasks/ (bun run task list); needs-owner tasks wait for them.
- Done and committed through f2b6af3: everything in rounds 1–3 (gestures/recovery, previews, task list, pure modules, plan picking/dimensions/camera, modelling features, thumbnails, spatial queries, edit commands, IFC export, #7 #8? #9 #11 #12 #14–#18 #24, menu proposal docs/ui-menus.md).
- Active workers, one note each in this folder:
  - ui-build.md (#20 #22 #23 #19 grid, following docs/ui-menus.md section 6): owns src/app/index.html, style.css, main.ts, panel.ts, viewport.ts, overlay.ts, plan.ts, catalogue.ts, place.ts, shortcuts.ts, test/browser/editor.ts.
  - tools.md (W02 W04 W05 R04 R05 G07, #8): owns src/app/tools.ts, edits.ts, gesture.ts, tool-*.ts, test/browser/tools.ts. Shared: src/app/tool-ui.ts (add only).
  - site.md (#21 site features: paths, roads, fences, areas; CLI site plan): src/geom/site*.ts, site parts of src/core/spec/normalize/validate, schema/, docs/format.md, src/cli/render-plan.ts, src/app/plan-site.ts.
  - model2.md (bands in exports, shaped openings under slopes, hip dormers, stair railings): src/geom/floor*, opening-shapes, roof*, dormer, scene.ts, src/export/elements.ts, twin.ts; stairs/wall parts of core files.
- Next: F07 direct manipulation and G03–G05 snapping (after tools.md), site drawing tools in the editor (after site.md and ui-build.md), roof/dormer and stair inspectors, finish-band painting, Q02 gate.
