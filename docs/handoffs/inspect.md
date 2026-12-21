# inspect — #43 inspector polish, #44 menu leftovers (non-tools), #36 element info panel
Owner: claude-inspect. Mine: src/app/{index.html,style.css,main.ts,panel.ts,inspector.ts,viewport.ts,overlay.ts,plan.ts,library.ts,shortcuts.ts,tasks-panel.ts}, test/browser/editor.ts; `info` in src/core/spec.ts, normalize.ts, schema/house.schema.json, docs/format.md (add only to edit-ops.ts).
Not mine: tools.ts, tool-*.ts, edits.ts, snap.ts, gesture.ts, place.ts, commands.ts.
Status: started 2026-12-21. First check: failing tests for Top width / swatch colour.
Codex identity resumed #36 #43 #44. Main/index limited to inspector and menu elements, no task status edits. First check existing swatch, draft and task behavior, then typecheck and browser suite.
Current changes #43 #44 in panel, main, index, tasks-panel, files, style, segment-options. Advanced mountHaField already present. Next verify menus and add element info.
Element info now in src/app/element-info.ts and panel.ts. First typecheck passed. Browser suite running. Need verify YAML persistence and document fields.
First browser suite passed. Added targeted inspector coverage to test/browser/editor.ts and info documentation in docs/format.md. Current typecheck passes. Running extended browser suite.
Extended browser found content width only 86 px with 98px control. Set single-unit fields to 110 px and rerun. Focused edits and HA match tests 24 passed.
Completed #36 #43 #44 editor work. Extended bun run test:browser passed at DPR 1/2, plus typecheck and diff checks. No commits. Parent handles statuses. Model extents are axis-aligned. Opening size uses nominal dimensions, not slope clipping. Small phones retain native options. Existing HA advanced and friendly mountHaField confirmed. Other workers concurrently edited main, tasks-panel, index. No schema edits needed for extensible info mapping.
