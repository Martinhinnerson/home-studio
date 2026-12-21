# site (claude-site) — complete (task #21 left open for browser tools)
- Goal: owner task #21: site.features in format+builder; 2D site plan `preview --view plan --floor site`.
- Files: src/core/site-features.ts (new; normalize + errors), normalize.ts (wiring, uids list site.features), spec.ts (SiteFeature, Gate, Site.features?), schema $defs site_feature/gate, docs/format.md "Garden features"; src/geom/site-shape.ts (fillet, strips, areaMinus), src/geom/site-features.ts (builder), site.ts (buildGround adds feature nodes to base.objects, cuts ponds); src/app/plan-site.ts; src/cli/render-plan.ts sitePreview; src/cli/preview.ts `--floor site` (small edit).
- Contract note: build.ts not edited; it should call buildFeatures(house, mats) itself and buildGround drop the side effect.
- model2's railing/bands edits in spec/normalize/schema/format.md kept intact.
- Verified: bun test test/site-features.test.ts 18 pass; site.test + site-examples green; typecheck clean; full bun test 1258 pass, 5 fail in other workers' in-progress tests (cli-edit stale revision, cli-query --fail, cli-preview-plan room key iso #28, app-catalogue placement).
- Images: scratchpad site/g1-g6.png (3D), plan1.png, plan2.png (site plan).
- Limits: flat grade only; lawn holes by trapezoid sweep (many tris on curvy cuts); gates swing only (no sliding/double); features not in twin.json/building.json/IFC; crossing paths separated by 0.7 mm lifts, not merged.
- Next (editor): Site view in browser plan via sitePlanSvg; line/polygon drawing tools, point editing, gate placement, edit ops for site.features.
