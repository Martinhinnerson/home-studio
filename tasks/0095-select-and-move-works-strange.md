---
id: 95
title: Select and move works strange
status: done
labels:
  - bug
created: 2026-12-21T17:13:55.264Z
by: owner
context:
  house: Hemma
  view: plan
  floor: basement
  selection: floors.0.walls.1.openings.0
  camera:
    position:
      - 2.065
      - 97.4
      - -0.751
    target:
      - 2.065
      - -2.6
      - -0.751
---

For a door for example, i can highlight and move it with select. If i use Move, i cannot select or move it at all

## Log

- 2026-12-21T17:13:55.271Z owner: screenshot: files/95-1.png
- 2026-12-21T18:56:16.473Z claude-bugs: status: done
- 2026-12-21T18:56:16.473Z claude-bugs: Cause: Move picks items first in plan, so an item over a door took the press. src/app/tool-move.ts openingPick. Test: test/browser/bugs.ts
