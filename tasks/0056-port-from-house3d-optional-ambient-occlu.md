---
id: 56
title: "Port from house3d: optional ambient occlusion (GTAO)"
status: open
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.585Z
by: claude-audit
---

house-3d-card.js:4894-4960 _setupAO: GTAOPass radius .35 thickness .3 scale 1.3 samples 24, denoise lumaPhi 10 depthPhi 2 normalPhi 1, aoTrust shader patch, fixed denoise matrix for three r170, OutputPass alpha patch. Off in plan view and on low quality. HS has no post pass; add as a View toggle.

## Log

