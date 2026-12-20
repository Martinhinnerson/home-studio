# Lead (Claude) — round 3: modelling and editor, four workers
- Owner direction: make home-studio a really good modelling program and editor. The owner's house is good enough for now; don't polish or match it. Never deploy, publish or edit a private house.
- Committed through 740e5ed. Done earlier (per the Codex lead note): B01–B04, B09–B11, C01–C03 (move/turn), F03, A01–A05, P02, P04, R01, R02, R06/F01/F02/F04/F05/F06 subsets, adaptive grid, T01/T02. Recheck rows before closing.
- Active workers, one note each in this folder:
  - trust.md (B05–B08, then Q01): owns src/app/main.ts, tools.ts, place.ts, test/browser/*.
  - pure.md (C06, W01, W03, R07): new pure modules src/core/units.ts, src/geom/wall-graph.ts, src/geom/openings.ts, src/geom/enclosure.ts and their tests only.
  - model.md (roofs, finish bands, shaped openings, stairs levels): src/geom/{floor,floor-mesh,roof,site,stairs*}.ts, src/core/{spec,normalize}.ts, schema/, docs/format.md, examples under test/fixtures/model/.
  - preview.md (A06, A07): src/cli/preview.ts, src/cli/inspect.ts, new src/cli/render*.ts, their tests.
- Integration of pure modules into tools/panel waits for trust.md to finish (single writer of main.ts/tools.ts).
- Next after this round: P05–P07 plan editing, W02/W04/W05 wall and opening tools on W01/W03, R03–R05 room tools, F07 direct manipulation, G03–G05 snapping.
