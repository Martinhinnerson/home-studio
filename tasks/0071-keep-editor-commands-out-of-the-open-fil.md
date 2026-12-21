---
id: 71
title: Keep editor commands out of the open File menu
status: open
labels:
  - editor
  - agent-ready
  - bug
  - p1
created: 2026-12-21T14:41:50.724Z
by: Astra
---

P1 · Chrome on /?example=small-villa&view=plan. Open File and press PageUp. Chrome switches to Upper floor with File still open. main.ts intercepts only Escape and vertical arrows there. Verify PageUp and destructive shortcuts cannot change the background while navigating the menu. Preserve arrow navigation, Enter activation and Escape focus return.

## Log

