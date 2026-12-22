---
id: 164
title: Flaky browser checks under parallel load
status: open
labels:
  - agent-ready
  - testing
  - p2
created: 2026-12-22T08:53:24.670Z
by: claude
---

Under checkpoint --browser=all (5 at a time) two suites failed once each and passed on rerun: 'editor' at test/browser/editor.ts:567 asserts a Furniture-tab picture is already complete right after the tab opens (needs a wait for load); 'items' failed once in the isolated tree with no message captured. Make the editor check wait for the image's load event, find the items race, and make checkpoint print the failing suite's error tail.

## Log

