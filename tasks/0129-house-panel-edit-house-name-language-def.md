---
id: 129
title: "House panel: edit house name, language, defaults and site settings through house.set and site.set"
status: done
labels:
  - agent-ready
  - editor
  - p2
created: 2026-12-22T07:15:59.695Z
by: claude
taken_by: claude-housepanel
taken_at: 2026-12-22T14:30:38.933Z
---

Follow-up to #119: the commands exist, but the House panel only covers floor settings. Add the house-level fields (name, language with the id-rename warning, defaults) and the site scalars (grade, plot, centre, location) to the panel, through the commands.

## Log

- 2026-12-22T14:30:38.933Z claude-housepanel: taken
- 2026-12-22T14:33:20.773Z claude-housepanel: status: done
- 2026-12-22T14:33:20.773Z claude-housepanel: House & site group at top of House tab: src/app/panel-house.ts (new), panel.ts, core/ops/settings.ts (LANGUAGE_WARNING export), style.css; tests test/app-panel-house.test.ts, test/browser/house-panel.ts (+package.json, tools/browser-suites.ts)
