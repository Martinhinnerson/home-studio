# query — F08, A09 (worker) — done
- New: src/geom/clearance.ts (pure), src/cli/query.ts, test/clearance.test.ts, test/cli-query.test.ts, test/fixtures/query/house.yaml. main.ts: one dispatch line and one usage line.
- `query <house> contents|near|clearance|violations` (see `query --help`), text by default, `--json` envelope {version,revision,units,result}. Exit 0 ok, 1 read, 2 invalid, 4 not found.
- Rules: contact (<= 5 mm, TOL) is not a collision; vertical intervals tell stacked from collision; rugs/flat ground types never collide; chair under table = tucked (assumed); item inside another's footprint with its base >= 5 cm higher = stacked (assumed). Door gaps are not wall; windows are.
- Door swing = sector of the leaf (door.swing deg) on its `opens` side; passage = door width x (wall face + 0.5 m) both sides. Both ignore items starting above the door.
- Approx flags: size-nominal, size-default, depth-assumed, height-nominal, model-bounds, rect-no-rotation, lamp-nominal. Nominal sizes come from src/app/catalogue.ts.
- Limits: footprints are boxes (L-shaped sofas, round things are 32-gons); ceiling/pendant lamps are not measured; no sloped-ceiling height check; "outside rooms" tests the item centre only; violations skips the garden unless --floor site; wall faces are centre-line boxes (no mitred corners).
