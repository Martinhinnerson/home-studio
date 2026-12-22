---
id: 277
title: "Palette picker: filter by palette/vendor"
status: done
labels:
  - agent-ready
  - editor
  - paint
created: 2026-12-22T18:05:25.709Z
by: claude
taken_by: claude-palfilter
taken_at: 2026-12-22T18:05:34.842Z
---

Owner request: in the colour menu (Paint tool picker and Materials > From palette, the shared palette-picker.ts), filter the colours by palette/vendor. Chips 'All' + one per loaded palette (label, colour count; house palettes marked), multi-select, remembered across opens (localStorage); search applies within the chosen palettes; also filter by collection (interior/exterior) when a palette has collections. Must stay fast with ~8000 colours (render lazily/capped, show 'N more'). Accept: browser test with two fixture palettes toggles a vendor and sees only its swatches, search within it, choice remembered after reopen; 375 px screenshot: chips scroll sideways, no overflow.

## Log

- 2026-12-22T18:05:34.842Z claude-palfilter: taken
- 2026-12-22T18:12:07.955Z claude-palfilter: status: done
- 2026-12-22T18:12:07.955Z claude-palfilter: Palette/vendor chips (All + per palette with count, house marked), collection chips, multi-select, remembered in localStorage, search within chosen palettes, 60 swatches + 'N more…'. Files: src/app/palette-picker.ts, src/app/style.css, test/browser/palette-filter.ts, package.json, tools/browser-suites.ts
