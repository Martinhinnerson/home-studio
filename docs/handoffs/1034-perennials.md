# 1034 perennials: herbaceous half of the plant library (claude-perennials)

Status: done, ready to land. Branch `1034-claude-perennials` from `garden-round2`.

- 73 new records in library/plants: 47 perennials (two are ferns), 6 grasses, 14 bulbs, 6 annuals. No code, no existing record changed.
- Verified with a fresh index: garden-plants, -observed, -calendar, -tasks, -kitchen tests and typecheck pass.
- library/plants/index.json is not committed. Until `bun run library:plants` is run, two index checks in garden-calendar.test.ts fail.
- Not run: whole `bun test`, checkpoint, browser suites.

Decisions
- Bloom follows the observations for wild species, nurseries for cultivars. check-plants: lamprocapnos, cosmos and tagetes differ; each record says why.
- Flowers do not use `cultivation.yearly` or `frost`: those make isCrop() count them as kitchen crops. Annuals have sowing times in
  `cultivation`; dahlia and pelargonium have planting out in `care`, as it comes back every year.
- Lupinus polyphyllus is in the library but says DO NOT PLANT (national list of invasive alien species since 15 May 2026).

Open for the lead
- geranium-rozanne was written but held back: garden-calendar.test.ts and test/browser/garden-year.ts use it as the unknown plant.
- No schema field for poisonous or forbidden plants; both are only in notes, so nothing can filter on them.
