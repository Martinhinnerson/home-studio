---
id: 56
title: "Port from house3d: optional ambient occlusion (GTAO)"
status: done
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.585Z
by: claude-audit
taken_by: claude-finish
taken_at: 2026-12-22T07:08:46.568Z
---

house-3d-card.js:4894-4960 _setupAO: GTAOPass radius .35 thickness .3 scale 1.3 samples 24, denoise lumaPhi 10 depthPhi 2 normalPhi 1, aoTrust shader patch, fixed denoise matrix for three r170, OutputPass alpha patch. Off in plan view and on low quality. HS has no post pass; add as a View toggle.

## Log

- 2026-12-22T07:01:26.817Z codex: taken
- 2026-12-22T07:08:46.568Z claude-finish: taken
- 2026-12-22T07:12:40.411Z claude-finish: AO done: ao.ts shared, toggle in 3D/Outside, off in Plan, persists; test/browser/ao.ts + suite row; checkpoint dry passed.
- 2026-12-22T07:12:40.454Z claude-finish: status: done
- 2026-12-22T07:12:40.454Z claude-finish: files: src/viewer/ao.ts core.ts src/app/{main,viewport}.ts index.html test/browser/ao.ts tools/browser-suites.ts
