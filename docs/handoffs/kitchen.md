# kitchen (#125) — claude-kitchen, done, uncommitted
- Owner direction: keep it simple. Types: `kitchen` (rewritten in src/geom/furniture-built-in.ts: `units`, `handle` bar|none, `sink`, `hob`, `upper`, `material`, `worktop`; old items draw as before) and new `closet` (`doors`, `door_style` sliding|hinged, `material`, `frame`).
- Library: `lib:entry-storage` (owner's entre-forvaring, approved; audit row in docs/library-house-models.md; tools/library/import-glb.ts spec + 'Dörrmatta'). Piano/sofa were already `lib:piano-upright`, `lib:sofa-jattebo`. Kitchen run, wardrobes, doors: parametric, not GLB.
- Editor: Furniture tab places both with defaults (PLACE_DEFAULTS in catalogue.ts); Properties 'Options' section (TYPE_OPTIONS, panel.ts). item.set keys in ITEM_EXTRA_KEYS. Schema type list + docs/format.md updated. Thumbs: closet, kitchen, entry-storage added (only those; do not rerun all).
- Tests: test/furniture-built-in.test.ts, test/browser/kitchen.ts (+ row in tools/browser-suites.ts).
- Rebuild: scratch copy + batch in scratchpad/kitchen (house.yaml, batch.json, shots). Not written to ~/Projects/home.
- Gaps seen: tall furniture is not cut at the floor's view height like the house's split `upper` parts.
