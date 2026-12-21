# Edit preview worker: A08
- Scope: src/cli/edit-preview.ts (new), flag handling in src/cli/edit.ts, test/cli-edit-preview.test.ts.
- `edit house.yaml [--expect REV] --preview OUT.png [--view plan|3d] [--floor ID] < batch.json` (dry run only; --write is refused).
  Output PNG: BEFORE | AFTER side by side, labels, same frame = changed ids' bounds (before and after) + 1.2 m, min 3 m.
  Changed items: orange outline+tint in AFTER, dashed red "was here" in BEFORE. JSON gains `preview` {file,bytes,width,height,
  floor,changedIds,changedBoundsMetres,frameMetres,ms,sourceBytes,notes}. OUT must not exist (wx), like `preview`.
- plan: resvg, no Chrome (~80-160 ms). 3d: own headless-Chrome code (preview.ts untouched), one camera box for both panels,
  changed items tinted orange (~1.5 s).
- Limits: wall/opening ids are derived indexes of the AFTER state, so the BEFORE outline of a wall may name a different wall
  after inserts/deletes; deleted things show only in BEFORE. 3D tints items only (not walls/rooms/openings). Labels need a font
  (see HOME_STUDIO_FONT), else dropped with a note. Frame for 3D is a ground-plane box, floor height 2.4 m.
- Verified: bun test test/cli-edit-preview.test.ts; byte-identical file checked in the test.
