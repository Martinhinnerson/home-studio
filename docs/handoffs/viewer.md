# #77 viewer contract — complete (claude-viewer), uncommitted
- Goal: HouseViewer v1 contract, dependency map, pair check, fixtures, fakes. Foundation for #78–#83. No deploy, no HA.
- Files: src/viewer/contract.ts, src/viewer/fakes.ts, docs/viewer-contract.md, test/viewer-contract.test.ts,
  test/fixtures/viewer/{build.ts,bungalow/house.yaml,small-villa/house.yaml}; build id: src/export/glb.ts (assetExtras),
  src/build.ts (writeHouseGlb), src/cli/main.ts (build uses writeHouseGlb).
- Not touched: src/ha/*, src/app/ha-api.ts (#80), ha-house3d.
- Decisions: GLB `asset.extras.build {id, at}` = twin.build. checkPair: ids decide; legacy (no GLB id) ok unless strict;
  floors and elements always checked. Viewer source in src/viewer/, built to one ESM with three external, vendored by
  ha-house3d like three (doc section 4). Fixture GLBs 1.9/2.5 MB → built in memory by test/fixtures/viewer/build.ts.
- Verified: bun run typecheck clean; bun test 1455 pass 0 fail.
- Not committed: the brief said no state-changing git. Lead: `bun run checkpoint -m "#77 viewer contract" <files above>`.
- Next: #78 extracts the renderer into src/viewer/index.ts against contract.ts.
