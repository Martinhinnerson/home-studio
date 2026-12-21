# model — complete
- Goal: format+builder features (roofs, finish bands, shaped openings, stairs). Additive: houses without the new keys build as before (all old comparisons green).
- Files: src/geom/{floor,roof,site}.ts; new src/geom/{roof-faces,dormer,opening-shapes}.ts; src/core/{spec,normalize}.ts; schema/house.schema.json; docs/format.md; test/fixtures/model/{roofs,finish-bands,shaped-openings,stairs}.yaml; test/model-{helpers.ts,roofs,finish-bands,shaped-openings,stairs}.test.ts (60 tests).
- Roofs: overhang {eaves, gables} (spec verge), fascia, barge, ridge_cap, gable_facade, against, joins (planar faces), dormers (ceiling rises under them). Rain roof unchanged (main roof).
- Finish bands: Wall.bands; faces cut at band edges; above-cut parts in the wall's upper object. Angled walls now take left/right finish.
- Shaped openings: Opening.shape/outline (round, hex, arch+rise, polygon+points), windows and open only.
- Stairs: z, shape straight|l|u, turn, width, landing.
- Verified: bun test 1135 pass; the only failure is the unhandled import in test/app-commands.test.ts (another worker). Typecheck errors only in test/app-commands.test.ts and src/export/ifc.ts (not ours).
- Limits: shaped openings ignore sloping ceilings; dormers only on gable/shed (and hip long sides untested); joins only gable/shed into gable/hip/shed/flat; bands not exported to building.json/elements; editor paint overwrites a band list with a string.
