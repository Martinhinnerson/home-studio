---
id: 200
title: Header overflows at 375 px when the house has unsaved changes
status: done
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:58.028Z
by: claude-sitetools
taken_by: claude-header
taken_at: 2026-12-22T15:15:56.373Z
---

Found during #92's audit. At 375 px with a dirty house, the Save button (primary) widens #toolbar to about 410 px, so the whole page scrolls sideways: the settings button and the right of the tools rail and Properties go past the screen. Reproduce: load test/fixtures/site/garden.yaml at 375x740, draw any site feature, measure document.querySelector('#toolbar').getBoundingClientRect().right. Accept: a browser check at 375 px after an edit finds no element of the header, the rail or the panel past 375 px.

## Log

- 2026-12-22T15:15:56.374Z claude-header: taken
- 2026-12-22T15:18:21.561Z claude-header: Fixed: body grid column was auto, so the header min-content (about 428 px) widened the page. body now uses minmax(0,1fr); house name shrinks with ellipsis. Files: src/app/style.css, test/browser/header.ts (new suite header in tools/browser-suites.ts), docs/handoffs/200.md. Uncommitted.
- 2026-12-22T15:18:21.627Z claude-header: status: done
- 2026-12-22T15:18:21.627Z claude-header: Files: src/app/style.css (body grid-template-columns: minmax(0,1fr)), test/browser/header.ts, tools/browser-suites.ts (header suite row), docs/handoffs/200.md. Test: header browser check at 375 px after an edit passes; project-layout passes; typecheck clean; bun test 1980 pass. Screenshot /private/tmp/claude-501/s/845783778423/scratchpad/header/after.png. Uncommitted per task rules.
