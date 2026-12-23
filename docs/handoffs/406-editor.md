# 406-editor: the editor side of map placement (done, uncommitted)
Done: site.set geo (+ old latitude/longitude update it); House ▸ Place on map (src/app/panel-place.ts, geo-pick.ts);
GET /api/ha/location; Render ▸ Surroundings (src/app/render-map.ts); north in drawing export and sun study;
core fix: document.ts no longer rounds a bare degree value on replace. Docs: ui-menus, format, agent-guide, ha-connection.
Changed assertion: test/browser/controls.ts latitude limit ±90 -> "At most 85°" (geo's limit).
Verified: typecheck; related unit files; browser map-panel, house-panel, swedish, controls, render, sun, static.
map.ts passed on rerun with STEP_TIMEOUT_MS=240000 (first run timed out in V.mount, load ~16).
Not run: layers, settings, full bun test, land. Screenshots: session scratchpad ux/406/.
Left: certainty has no mark for site.geo (nothing to lock). "From the survey" assumes SWEREF 99 TM.
Next: review, then commit with bun run checkpoint --browser.
