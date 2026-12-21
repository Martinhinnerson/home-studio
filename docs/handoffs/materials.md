# materials (task #50, claude-materials)
Why patterns were missing: the editor only gave materials a colour; `extras.pattern` was never read (only the HA card draws it).
Done:
- src/app/patterns.ts: the card's patterns ported (planks, herringbone, tiles, pavers, slabs, gravel, grass, lawn, lattice, wall patterns), scaled in metres; recolour; `patternUvs`; swatches; `planPatterns` (SVG fills for the vector plan).
- src/app/three-scene.ts: MaterialCache puts the texture on patterned materials, meshGeometry makes uvs from house x/y/z (floors by x,y; walls along the face and by height).
- src/app/materials-library.ts: Materials tab (search, floor/wall/façade/roof/outdoor, "This house" first, hover preview, click arms Paint), New material… dialog, addMaterial writes `materials:`.
- Format: `materials.<id>.scale` (number, pattern size) added to MaterialSpec, extras, schema, docs/format.md. The `materials:` section already existed.
- Furniture tab: "This house" lists the house's items' own `model:` (lib:, kit, .glb); click places that type with the model (library.ts houseModels, place.ts/catalogue.ts take `extra`).
Hooks: panel.ts (tab + actions paint/armed), main.ts (paint action sets tools.paint.material then setTool('paint'); planPatterns in showRooms), index.html (tab), style.css. No change to tools.ts/tool-*.ts/tool-ui.ts.
Tests: test/app-patterns.test.ts, test/app-materials-library.test.ts, test/browser/materials.ts (`bun run test:materials`).
Open: the HA card ignores `scale`; pavers_herringbone is not a library id (only made by site paving), so not in the grid; patterns' uvs use object-local coords (same as card for floors).
