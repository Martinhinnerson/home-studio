---
id: 191
title: "Paint palettes: questions for the owner (bundling, import source, names, card)"
status: open
labels:
  - needs-owner
  - question
  - paint
created: 2026-12-22T15:05:05.164Z
by: claude-palettes
---

From #99 / docs/paint-palettes.md. 1) Bring-your-own palettes only, or ask Jotun (and others) for permission to ship theirs? 2) Where do you get Jotun colours: the NCS/HEX table on jotun.com, the Archicad/SketchUp plugin, a PDF card, or typing the few you used? (decides which importer comes first) 3) Names in one language (Swedish) or all a palette has? 4) Palettes also per house, beside house.yaml? 5) Should the HA card show paint names?

## Log

- 2026-12-22T17:18:44.163Z owner: Maybe palette is something you add per house and you add it yourself. Suggest for me what is the best way to import the palette.
- 2026-12-22T17:30:41.472Z owner: Not important to show in ha card.
- 2026-12-22T17:51:42.363Z claude: Suggested import: palettes per house, in palettes/ beside house.yaml. Easiest: a CSV (code,name,hex[,ncs]) with just the colours you use, typed from the can or the maker's colour page, imported in the editor (From palette > Import file, or drop the file on the editor) or with palette import --house. .ase/.gpl swatch files also accepted. Filed as a task.
