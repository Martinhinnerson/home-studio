---
id: 168
title: "Terrain: report conflicting nested flat pads before averaging their heights"
status: open
labels:
  - terrain
  - agent-ready
created: 2026-12-22T12:17:26.668Z
by: codex
---

## Log

- 2026-12-22T12:17:37.165Z codex: Repro: plot [0,0,20,20], terrain step 0.5; outer closed flat pad [[2,2],[18,2],[18,18],[2,18]] h=0, inner [[6,6],[14,6],[14,14],[6,14]] h=2. normalize succeeds; groundAt(solveTerrain(site),10,10)-site.grade returns 0.999999988. Boundary intersection validation misses nested overlap; fixed-node pins average. Add diagnostics naming conflicting pads and define or reject conflicting constraints. Acceptance: nested/crossing pad tests, preserve disjoint pads; check coarse-grid shared nodes. Distinct from retaining-wall #160. Confirmed by Bun script against public terrain fixture.
