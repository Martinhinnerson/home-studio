---
id: 183
title: When selecting the marksten fiskben part of the driveway, i cannot easily change material
status: done
labels:
  - bug
created: 2026-12-22T15:00:00.830Z
by: owner
taken_by: claude-pavemat
taken_at: 2026-12-22T15:02:36.542Z
context:
  house: Hemma
  view: floor
  floor: ground
  selection: site:paving:marksten-fiskben
  camera:
    position:
      - -30.363
      - 13.774
      - 2.865
    target:
      - -4.687
      - 0.064
      - -1.877
---

## Log

- 2026-12-22T15:00:00.833Z owner: screenshot: files/183-1.png
- 2026-12-22T15:02:36.542Z claude-pavemat: taken
- 2026-12-22T15:08:16.833Z claude-pavemat: status: done
- 2026-12-22T15:08:16.833Z claude-pavemat: Handles: SiteTool.at3 put flat handles at the floor's z, not site.grade (the paving, selected in a floor view, floated above); handleAt now hit-tests in screen pixels. Added Pattern choice for paving; garden.yaml L-paving; test in test/browser/pathpick.ts. Files: src/app/tool-site.ts, src/app/panel-site.ts, test/browser/pathpick.ts, test/fixtures/site/garden.yaml, test/site-features.test.ts
