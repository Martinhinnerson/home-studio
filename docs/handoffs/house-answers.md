# House answers (worker claude-house)

Task: apply the owner's answers to house tasks #1–#6 in the owner's house file (outside this repo).
Backup of the house folder and before/after images: in the session scratchpad (not in the repo).

Status: all six closed.
- #2, #3: accepted as they are; nothing changed.
- #1: kitchen tiles are finish bands on two walls; the tile primitive was cut out of the counter model, the upper tile model removed.
- #4: house-file fix (light = the lamp entry's `points`; fittings had been moved without their lights). Two baked floor
  lamps became `kind: floor` lamps; two lights moved onto their fittings. No code bug.
- #5: one balcony kept (the floor's tiled one with a glass railing) as a `parts` entry; the roof model's copy went with the roof.
- #6: main roof and bay roof are `roofs:` entries (dormer, fascia, barge, ridge cap, chimney); ceiling `{knee}` only;
  `site.rain` dropped (twin derives it). Roof windows stay a small model (no roofs feature for them).

Code change (general bug, found in #6): src/geom/roof.ts drew gable triangles from the eaves over a floor with knee walls,
covering that floor's gable walls and windows. Gables now start at the floor's height there. Test: test/model-roofs.test.ts
("over a floor with knee walls ..."); docs/format.md notes it. `bun run typecheck` and `bun test` (1320 pass) after it.

Open for the owner: whether the balcony railing really is glass; the chimney is 0.27 m lower (no height key for chimneys).
