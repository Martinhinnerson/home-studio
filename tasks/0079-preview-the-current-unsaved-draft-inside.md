---
id: 79
title: Preview the current unsaved draft inside Home Studio
status: done
labels:
  - ha
  - agent-ready
  - p1
created: 2026-12-21T14:55:17.360Z
by: codex
taken_by: claude-render
taken_at: 2026-12-21T17:19:41.168Z
---

After #78. Add Render in the app using the shared viewer. Build the matching pair locally from one draft revision. Expose simulated sun, weather, lamps, doors and sensors. Verify offline operation without HA calls, stale builds discarded, and return to the same selection, floor, camera, dirty state and undo history. Include the static build.

## Log

- 2026-12-21T17:19:41.168Z claude-render: taken
- 2026-12-21T17:29:47.744Z claude-render: Render built against the contract with a temporary stub viewer (src/app/render-stub.ts via render-viewer.ts). test:render passes on both examples + static build. Waiting for #78's src/viewer/index.ts to swap in. See docs/handoffs/render.md.
- 2026-12-21T17:35:28.456Z claude-render: status: done
- 2026-12-21T17:35:28.456Z claude-render: Render with simulation on the shared viewer (src/viewer/index.ts from #78, uncommitted). Files: src/app/render-*.ts, main.ts, index.html, style.css, build-worker.ts ('pair'), test/browser/render.ts, package.json test:render. Not committed: depends on #78's files; see docs/handoffs/render.md.
