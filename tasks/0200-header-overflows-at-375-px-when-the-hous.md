---
id: 200
title: Header overflows at 375 px when the house has unsaved changes
status: open
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:58.028Z
by: claude-sitetools
---

Found during #92's audit. At 375 px with a dirty house, the Save button (primary) widens #toolbar to about 410 px, so the whole page scrolls sideways: the settings button and the right of the tools rail and Properties go past the screen. Reproduce: load test/fixtures/site/garden.yaml at 375x740, draw any site feature, measure document.querySelector('#toolbar').getBoundingClientRect().right. Accept: a browser check at 375 px after an edit finds no element of the header, the rail or the panel past 375 px.

## Log

