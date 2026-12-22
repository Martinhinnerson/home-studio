---
id: 137
title: Tests must not read the owner's private house files
status: open
labels:
  - agent-ready
  - testing
  - p2
created: 2026-12-22T07:58:05.112Z
by: claude
---

Seven test files reach into ~/Projects/home (core-normalize, roof-commands, core-document, io.models, and the browser suites items, stairwell, stairs). They skip when the files are missing, so they add no coverage on other machines, and they break when the owner's house changes (stairs.ts broke when the rebuild gained stairs). Move what they check to public fixtures under test/fixtures, and keep any owner-house run opt-in through an environment variable.

## Log

