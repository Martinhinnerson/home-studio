# ui-build — docs/ui-menus.md §6 steps 1–12 (#20, #22, #23, #19) — DONE, uncommitted
Owner: claude-ui. Not mine: tools.ts, edits.ts, gesture.ts, tool-*.ts, ha-*.ts; src/geom|core|cli|export, commands.ts.
Done (2026-12-21): all 12 steps; #19 #20 #22 #23 closed; #31 picker wired (note on #31, left open for its owner).
- New: src/app/{shortcuts.ts (SHORTCUTS: keys, ? sheet, tooltips), icons.ts (sprite), help.css, inspector.ts
  (describe/fmt/parseNum), library.ts (Furniture tab grid, preview, drag to view, recent)}.
- Changed: index.html (top bar File ▾, rail nav#tools, #context-bar, pills #views/#show/#nav, #panel-tabs,
  #empty start card), style.css (appended sections incl. ≤820px phone layout), main.ts (menus, keys, camera loop,
  nudge, drop-to-place, HA menu), panel.ts (tabs, friendly inspector, Advanced raw keys, HA picker),
  viewport.ts (zoomBy, panBy, orbitBy, groundAxes, visibleWidth), place.ts (rememberPlaced), elevation.ts (text inputs).
- Keys: Walls L, Outside 1, I Furniture, C Surroundings, WASD/arrows pan, Q/E orbit, +/− zoom, N task, ? sheet.
- Test: editor.ts opens #file-button before #save-as, Show menu before #plan-items, Furniture tab before
  [data-place]; 'w'→'l'; new menuKeys (pan, typing, L/1/?, nudge, picture, drag-drop).
Verified: typecheck clean; bun test 1285 pass; test:browser, test:tools, test:ha, test/browser/tasks.ts pass.
Open: File ▸ Drawing… when src/app/drawing-export.ts (#33) exists; tool options still tools.ts markup (no
segmented controls); Tasks badge; "More" overflow on smallest phones not done (rail squeezes to 9 buttons).
