---
id: 186
title: "Paint palettes: CLI palette import|list|search|remove (user config)"
status: done
labels:
  - agent-ready
  - paint
created: 2026-12-22T15:05:04.993Z
by: claude-palettes
taken_by: claude-palcli
taken_at: 2026-12-22T15:08:07.420Z
---

Depends on the palette format task. See docs/paint-palettes.md §3 'CLI'. home-studio palette import <file|-> --vendor <id> [--label] [--format csv|ase|json|text] writes ~/.config/home-studio/palettes/<vendor>.json (honour an env override for tests). Readers: csv/tsv with header detection (code,name,hex,r,g,b,ncs,lrv), Adobe .ase RGB swatches, pasted text lines like '<code> NAME | #rrggbb | S 1234-Y56R'. Report kept/skipped rows; warn when hex luminance (linear Y*100) and LRV differ by >10. Never fetch from a maker's website; tests use made-up fixtures only.

## Log

- 2026-12-22T15:08:07.420Z claude-palcli: taken
- 2026-12-22T15:09:51.844Z claude-palcli: status: done
- 2026-12-22T15:09:51.844Z claude-palcli: src/cli/palette.ts, test/palette-cli.test.ts, src/cli/main.ts (palette dispatch + usage), docs/paint-palettes.md §6. Uncommitted.
