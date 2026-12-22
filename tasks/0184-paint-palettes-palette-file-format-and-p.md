---
id: 184
title: "Paint palettes: palette file format and parser (src/core/palette.ts)"
status: done
labels:
  - agent-ready
  - paint
created: 2026-12-22T15:05:04.926Z
by: claude-palettes
taken_by: claude-palfmt
taken_at: 2026-12-22T15:05:58.980Z
---

See docs/paint-palettes.md §3 'Palette file'. Add src/core/palette.ts: types {format:'home-studio-palette/1', vendor, label?, source?, colours:[{code, name?, names?{lang:name}, hex, ncs?, lrv?, collection?}]}, parsePalette(json) with field errors, search(palettes, query) with accent folding (vagskum finds Vågskum) over name/names/code/ncs. Add test/fixtures/palettes/example.json with MADE-UP colours only (never a maker's data). Unit tests. No UI.

## Log

- 2026-12-22T15:05:58.980Z claude-palfmt: taken
- 2026-12-22T15:07:27.847Z claude-palfmt: status: done
- 2026-12-22T15:07:27.847Z claude-palfmt: Added src/core/palette.ts (parsePalette, formatIssues, hexLuminance, lrvMismatch, foldText, searchPalettes), test/fixtures/palettes/example.json (made-up), test/palette.test.ts (15 tests pass), docs/paint-palettes.md section 5. Uncommitted per instructions.
