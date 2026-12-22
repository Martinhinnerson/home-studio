---
id: 205
title: "Per-house palettes: palettes/ beside house.yaml, CSV import in the editor"
status: taken
labels:
  - agent-ready
  - editor
  - paint
created: 2026-12-22T17:51:42.326Z
by: claude
taken_by: claude-housepal
taken_at: 2026-12-22T17:52:12.969Z
---

From #191 (owner: a palette is something you add per house, yourself). Read <house folder>/palettes/*.json first, then the user config folder. 'palette import <file> --house <house.yaml>' writes there. Editor: Materials > From palette > Import file, and dropping a .csv/.json/.ase/.gpl onto the editor imports into the open house's palettes folder. CSV columns code,name,hex[,ncs] with a header; a downloadable template. Accept: unit tests for CSV/ASE/GPL parsing and the lookup order; browser test imports a CSV and paints a wall from it; tests use temp folders only.

## Log

- 2026-12-22T17:52:12.969Z claude-housepal: taken
