---
id: 62
title: "Kitchen 'upper: true' (wall cabinets) is also read as the viewer's cut flag, so the whole kitchen may hide in the cut view"
status: done
labels:
  - agent-ready
  - bug
  - format
created: 2026-12-21T12:24:03.115Z
by: claude
taken_by: claude-upper
taken_at: 2026-12-21T12:24:15.705Z
---

furniture.ts VIEWER_KEYS passes 'upper' to the node extras, but for type kitchen 'upper' is a boolean meaning 'has wall cabinets'. Check whether a kitchen with upper: true disappears in the cut view (build an example, look at the extras and the editor). Fix by not passing the type's own options as viewer keys (or renaming the viewer key), with a test. Also: docs say a .glb size within 0.5 mm is not stretched, the code uses 6e-4 m (0.6 mm): make them agree.

## Log

- 2026-12-21T12:24:15.705Z claude-upper: taken
- 2026-12-21T12:25:34.139Z claude-upper: status: done
- 2026-12-21T12:25:34.139Z claude-upper: Confirmed: viewport.ts hides any node with extras.upper unless walls are whole, so a kitchen with upper:true vanished in the cut view. furniture.ts: OWN_OPTIONS (kitchen: upper) are no longer forwarded as viewer keys. furniture-library.ts glb snap 6e-4 -> 5e-4 to match docs (0.5 mm); no test depended on 6e-4. Tests in test/furniture.test.ts. Files: src/geom/furniture.ts, src/geom/furniture-library.ts, test/furniture.test.ts
