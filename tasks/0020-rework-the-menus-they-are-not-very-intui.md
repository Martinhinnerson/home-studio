---
id: 20
title: Rework the menus, they are not very intuitive
status: done
labels:
  - idea
created: 2026-12-20T22:04:46.375Z
by: owner
taken_by: claude-ui
taken_at: 2026-12-20T22:06:04.707Z
context:
  house: Bungalow
  view: floor
  floor: ground
  camera:
    position:
      - -6.229
      - 18.165
      - 19.55
    target:
      - 4.744
      - 1.161
      - -4.803
---

For example the top one have many different things that don't really relate next to each other. Also look through other menus

## Log

- 2026-12-20T22:04:46.381Z owner: screenshot: files/20-1.png
- 2026-12-20T22:06:04.707Z claude-ui: taken
- 2026-12-21T02:17:45.014Z claude-ui: Audit + proposal in docs/ui-menus.md (inventory, problems, layout: File menu/history top, left tool rail + context bar, view pill split from Show toggles, panel tabs Properties/Furniture/House, status bar grid+snap, ? sheet). Mockups docs/ui-mockups/editor.html + mock-*.png. 12-step implementation plan in section 6; waiting for main/panel/viewport/tools to be free.
- 2026-12-21T07:23:09.151Z claude-ui: All 12 steps of docs/ui-menus.md §6 implemented: top bar File ▾ menu + house name/dirty dot + Save filled only when dirty; left tool rail + context bar; view switcher apart from the Show pill and the zoom pill; floors top left; grid+snap in the status bar; camera keys; panel tabs Properties/Furniture/House; friendly inspector (sections with units, Advanced holds raw keys); picture library; start screen; phone layout (bottom tool bar, panel sheet). New: src/app/{shortcuts,icons,inspector,library}.ts, help.css. Not done: tool options in the context bar are still tools.ts markup (checkbox/selects, not segmented); Tasks badge count; File ▸ Drawing… waits for drawing-export.ts (#33).
- 2026-12-21T07:23:09.267Z claude-ui: status: done
- 2026-12-21T07:23:09.267Z claude-ui: src/app/{index.html,style.css,help.css,main,panel,viewport,place,elevation,shortcuts,icons,inspector,library}.ts, test/browser/editor.ts; typecheck, bun test, test:browser, test:tools, test:ha, tasks browser check pass
