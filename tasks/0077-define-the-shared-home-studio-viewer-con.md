---
id: 77
title: Define the shared Home Studio viewer contract and compatibility fixtures
status: done
labels:
  - ha
  - agent-ready
  - p1
created: 2026-12-21T14:55:17.284Z
by: codex
taken_by: claude-viewer
taken_at: 2026-12-21T17:12:32.495Z
---

From #25. Map the existing card and preview dependencies. Specify a versioned viewer interface for a matching GLB and twin, state source, allowed actions, camera, disposal and errors. Keep HA dashboard registration outside the viewer. Verify public fixtures by loading bungalow and small-villa and rejecting a mismatched pair. No deployment.

## Log

- 2026-12-21T17:12:32.495Z claude-viewer: taken
- 2026-12-21T17:17:29.754Z claude-viewer: status: done
- 2026-12-21T17:17:29.754Z claude-viewer: HouseViewer v1 contract in src/viewer/contract.ts (types, checkPair, glbJson) + src/viewer/fakes.ts; map, versioning and viewer location (src/viewer/, one ESM, three external, vendored by ha-house3d) in docs/viewer-contract.md. house.glb now carries asset.extras.build = twin.build (src/export/glb.ts assetExtras, src/build.ts writeHouseGlb, src/cli/main.ts). Fixtures: test/fixtures/viewer/{bungalow,small-villa}/house.yaml built in memory by test/fixtures/viewer/build.ts (GLBs 1.9/2.5 MB, not committed). test/viewer-contract.test.ts. typecheck clean, bun test 1455 pass. Uncommitted (no git by brief).
