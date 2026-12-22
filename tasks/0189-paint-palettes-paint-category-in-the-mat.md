---
id: 189
title: "Paint palettes: Paint category in the Materials tab, From palette… and names in the inspector"
status: done
labels:
  - agent-ready
  - paint
created: 2026-12-22T15:05:05.098Z
by: claude-palettes
taken_by: claude-palmat
taken_at: 2026-12-22T15:13:43.058Z
---

Depends on the paint: field and picker tasks. src/app/materials-library.ts: a 'Paint' category for house materials with paint:, card shows vendor+code; 'New material…' gets 'From palette…' reusing the picker search. Inspector shows a wall finish as 'Vågskum (jotun <code>)'. Browser test.

## Log

- 2026-12-22T15:13:43.058Z claude-palmat: taken
- 2026-12-22T15:15:33.646Z claude-palmat: status: done
- 2026-12-22T15:15:33.646Z claude-palmat: Materials tab Paint chip + From palette… dialog (reuses palettePicker), paint info on cards/details, inspector paint-ref label; files: src/app/materials-library.ts, panel.ts, style.css, test/browser/palette-materials.ts, tools/browser-suites.ts, package.json. Not committed.
