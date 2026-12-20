# Lead (Claude) — round 3: modelling and editor
- Owner direction: make home-studio a really good modelling program and editor. The owner's house is good enough for now; don't polish or match it. Never deploy, publish or edit a private house.
- Committed through 740e5ed. Done earlier (per the Codex lead note): B01–B04, B09–B11, C01–C03 (move/turn), F03, A01–A05, P02, P04, R01, R02, R06/F01/F02/F04/F05/F06 subsets, adaptive grid, T01/T02. Recheck rows before closing.
- Active workers, one note each in this folder:
  - trust.md DONE (B05–B08, Q01 committed 7a34137). preview.md DONE (A06, A07, 4a84c14). tasks.md DONE (313c9b1).
  - pure.md (C06, W01, W03, R07): new pure modules src/core/units.ts, src/geom/wall-graph.ts, src/geom/openings.ts, src/geom/enclosure.ts and their tests only.
  - model.md (roofs, finish bands, shaped openings, stairs levels): src/geom/{floor,floor-mesh,roof,site,stairs*}.ts, src/core/{spec,normalize}.ts, schema/, docs/format.md, examples under test/fixtures/model/.
  - plan-edit.md (P05–P07, G06, then task #7): owns src/app/main.ts, tools.ts, viewport.ts, plan*.ts, overlay.ts, panel.ts, test/browser/editor.ts.
- Task list: tasks/ (bun run task list). Owner questions are needs-owner; loose ends agent-ready.
- Next: W02/W04/W05 wall and opening tools on W01/W03, R03–R05 room tools, F07 direct manipulation, G03–G05 snapping.
