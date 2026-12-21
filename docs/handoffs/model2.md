# model2 — complete
- Goal: follow-ups to model.md. Additive; old comparisons green.
- Bands exported: BimWall.bands (src/geom/scene.ts), set in floor.ts (straight and angled walls); twin.json walls via makeWalls (elements.ts). `finish` strings unchanged.
- Shaped openings under a slope: floor.ts ops(clip) cuts the outline flat at the ceiling's lowest point −5 cm (clipOutline in opening-shapes.ts), drops it under 0.3 m, throws a build error for a non-convex outline that sticks out.
- Hip dormers: roof.ts hip() builds the slopes as slabs with holes when dormers exist (hipDormers: long slopes only, must clear the hips, errors otherwise). Before: hip roofs ignored `dormers` in the mesh.
- Stair railings: `railing`, `railing_material` (spec, normalize, schema, format.md); floor.ts railing() + landingRoute(); runs() now reports its parts (layout).
- Tests: test/model2-{bands-export,shaped-slope,hip-dormers,stair-railings}.test.ts; fixtures shaped-slope, hip-dormers, stair-railings.
- Limits: shaped clip is flat at the slope's lowest point over the opening (a sloped cut would be nicer); a hip dormer needs room, the dormer can't straddle a hip; hip faces are slabs 0.12 m thick vertically (as before); railing has no end newel extension, ignores walls beside the stair, left/right only (no inner/outer names), rail posts every 3rd tread; bands on skins are not exported; angled walls export bands only (no `finish`, as before).
