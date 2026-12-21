# ifc — complete
- Goal: export IFC4 from the build (port of ha-house3d drawings/ifc.py).
- Files: src/export/ifc.ts, docs/ifc.md, test/export-ifc.test.ts; main.ts: `--ifc` flag on build (3 small lines).
- Verified: bun test (1161 pass), typecheck clean, ifcopenshell.validate 0 messages on both examples, geometry bboxes sane.
- Limits: see docs/ifc.md. Not done: sloped-wall trimming, library models for doors/windows, IFC import.
