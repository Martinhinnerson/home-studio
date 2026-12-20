# pure — C06, W01, W03, R07 (worker) — all DONE
- New files only: src/core/units.ts, src/geom/{wall-graph,openings,enclosure}.ts, test/{units,wall-graph,openings,enclosure}.test.ts. No existing file changed.
- Verified: bun run typecheck clean; bun test 1041 pass (new: units 17, wall-graph 30, openings 52, enclosure 30).
- Wall id: normalized Wall has no id; modules use `wall.id ?? wall.src` ("ground.walls[3]") plus the array index.
- Opening index = index in wall.ops (sorted by a), NOT the YAML openings order; on a reversed wall that is the reverse of offset order. The editor must map to YAML itself (door.src has the YAML index).
- Opening a/b are axis coords (x east-west, y north-south, local u angled); use wallFrame/openingSpan to get offsets from `from`.
- Limits: centre-line model (rect overlap within thickness is not a near miss); enclosure: free-standing wall/shaft = 'island' unsupported; different-thickness overlap unsupported; ext of free wall ends follows the builder (half thickness); sloped ceilings ignored by opening checks.
- Smoke-tested enclosure on the bungalow and small-villa examples: every room enclosed, area 5-15% under its centre-line rect.
