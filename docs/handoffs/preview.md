# Preview worker: A06 and A07
- Scope: src/cli/preview.ts, new src/cli/render-plan.ts, test/cli-preview-plan.test.ts. main.ts untouched.
- Added dependency: @resvg/resvg-wasm (pure WASM, no native build) in package.json and bun.lock.
- A06 plan (`preview --view plan --out x.svg|x.png`): layers rooms,walls,furniture,labels,ids via `--layers`;
  `--pixels N` budget (default 400000); `--focus id|uid|room key|wall src` crops (floor chosen from it).
  Same planBounds/itemSvg/wallSvg as the browser; test proves markup equals planDrawing(f, labels).
  Output JSON: bytes, width, height, pxPerMetre, extentMetres, omitted[], approximate[] (grouped, 6 ids each).
- PNG text needs a font file: system Arial/Helvetica/DejaVu/Liberation, or HOME_STUDIO_FONT=file[,family].
  Without one, text layers are dropped and reported in `omitted`.
- A07 (iso): Chrome as before, now always shadowless; `--width`; focus accepts id or uid; JSON adds bytes,
  dimensionsMetres, floorBoundsMetres, focusBoundsMetres, missingModels, ms. Missing model files fail the
  run up front (the builder cannot build without them), naming each item.
- Limitations: lamps and outdoor things are not on the plan (reported); items with `model` or unknown
  types are drawn as dashed/plain boxes (reported); 3D focus on lamps not supported; iso needs Chrome.
- Verified: typecheck, bun test (see lead report).
