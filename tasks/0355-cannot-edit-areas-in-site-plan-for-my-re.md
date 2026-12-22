---
id: 355
title: Cannot edit areas in site plan for my rebuild/house.yaml
status: done
labels:
  - bug
  - idea
created: 2026-12-22T20:23:38.052Z
by: owner
taken_by: claude-siteedit
taken_at: 2026-12-22T23:06:14.847Z
context:
  house: Hemma
  view: plan
  floor: ground
  selection: site:lawn:mark
  camera:
    position:
      - -4.275
      - 100
      - -12.044
    target:
      - -4.275
      - 0
      - -12.044
---

## Log

- 2026-12-22T20:23:38.058Z owner: screenshot: files/355-1.png
- 2026-12-22T23:06:14.847Z claude-siteedit: taken
- 2026-12-22T23:15:17.422Z claude-siteedit: Fixed: in the Site plan the big lawn under everything swallowed the clicks: clicking paving, a bed, a pond (or even the house) selected the lawn, and the orange outline you saw is that one lawn, drawn round every strip it is cut into. Now a click selects the area you see on top (paving or a bed over the lawn), and the lawn only where it shows. A selected area's corners drag, and with Select (V) a drag on the area moves it whole; Delete removes it; each is one undo step. Still open: with the lawn selected, the outline still traces every strip it is cut into (seams in its mesh); it should trace only the lawn's own outline. Moving a whole feature with the Move tool (M) and arrow-key nudges are not done yet.
- 2026-12-22T23:15:17.627Z claude-siteedit: status: done
- 2026-12-22T23:15:17.627Z claude-siteedit: Changed: src/app/site-pick.ts, src/app/plan-site.ts (export FEATURE_ORDER), src/app/tool-site.ts, src/app/tools.ts (one line + hint), test/site-pick.test.ts, test/browser/site-areas.ts, tools/browser-suites.ts, package.json. Not committed (lead commits).
