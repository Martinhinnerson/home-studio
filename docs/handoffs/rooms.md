# R01/R02, R06 subset, F01/F02/F05 subset — worker handoff
- Owner rooms. Pure geometry and room list in src/geom/room-geometry.ts, src/app/room-list.ts, edits.ts addRoom and panel.ts. Appended room and catalogue CSS to style.css.
- Validation and union area tests passed with bun test test/room-geometry.test.ts test/app-room-list.test.ts test/app-edits.test.ts (19).
- src/app/catalogue.ts and place.ts expose CATALOGUE and PlaceTool. Panel search or Enter starts preview. R rotates, optional base and repeat, Escape cancels. Placement uses existing editor history and unique explicit IDs.
- bun test test/app-catalogue.test.ts passed 4 tests. Lead owns main.ts wiring and browser/full checks after integration. Concurrent elevation and command edits in panel.ts.
- Preview envelopes are nominal kit or built-in sizes. Custom imports, parts, outdoor types, exact simple-style extents and catalogue asset availability checks remain outside this subset.
- Next check .catalogue input, [data-place="sofa"], click canvas, Escape and undo with bun run test:browser.
- Active P04. Owner rooms, src/app/plan-items.ts and test/app-plan-items.test.ts. Check SVG bounds, rotations, escaping and staircase directions first.
- P04 subset complete. itemSvg(f: Floor) uses centred data-uid groups for furniture and devices, data-src for stairs, nominal envelopes and dashed custom model proxies. Missing location or unknown dimensions skip a glyph. No lamps.
- bun test test/app-plan-items.test.ts passed 4 tests, 24 assertions. bun run typecheck passed. Next lead browser integration and visual inspection.
