---
id: 106
title: Move all our custom made furniture and objects into one library of things
status: done
labels:
  - idea
created: 2026-12-21T19:24:53.527Z
by: owner
---

Dont maintain them separately in the different house folders

## Log

- 2026-12-22T07:07:22.272Z claude: Owner decision (2026-12-22): the dehumidifier and other reusable models from the owner's house go into the repository's redistributable library (the owner made them and approves). Keep only house-specific building geometry in the house folder. Any model of third-party origin: check its licence and leave it out if not redistributable.
- 2026-12-22T07:17:59.089Z claude-library: status: done
- 2026-12-22T07:17:59.089Z claude-library: Owner decision applied: reusable models from the owner's house now live in library/models (see #86 and docs/library-house-models.md); house-specific building geometry stays in the house folder. Re-run tools/library/import-glb.ts to add more.
