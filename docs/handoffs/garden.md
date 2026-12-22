# #121 Garden features as commands and Site tools (claude-garden) — active
- Goal: paths, fences (+gates), decks, ponds, beds and the ground through commands, drawn by the builder, drawn with Site tools.
- Files (mine): src/core/ops/garden.ts (feature.add/set/delete, gate.add/set/delete, ground.add), test/garden-commands.test.ts, test/browser/garden.ts.
- Shared, added lines only: commands.ts (import, union, COMMANDS, case), schema (fence style mesh|glass), core/site-features.ts + spec.ts (same keys), geom/site-features.ts (mesh/glass fence), app/tool-site.ts (every change is a command now; new options), app/panel-site.ts (Type section), docs/format.md, tools/browser-suites.ts (row).
- #122 (claude-outbuild) keeps ramps in `site.ramps`, buildings as floors, canopies as roofs: I do not touch them; the only overlap is geom/site-features.ts houseHoles (theirs, one line).
- Verified: bun test (1675 pass), typecheck clean.
- Simplified on the owner's note: deck boards, bed edging and most tool options were cut; only fence style stays.
- Done: browser test garden, scratch rebuild. Isolated checkpoint blocked: shared files (commands.ts, spec.ts, geom/site-features.ts) hold other workers' unfinished edits.
