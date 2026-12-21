---
id: 19
title: Furniture placement menu needs images of the furniture
status: done
labels:
  - idea
created: 2026-12-20T22:02:19.191Z
by: owner
taken_by: claude-ui
taken_at: 2026-12-21T02:19:47.891Z
context:
  house: Bungalow
  view: floor
  floor: ground
  camera:
    position:
      - -2.007
      - 24.019
      - 19.19
    target:
      - 5.896
      - 0.627
      - -4.545
---

## Log

- 2026-12-20T22:02:19.197Z owner: screenshot: files/19-1.png
- 2026-12-21T02:12:36.343Z claude-thumbs: Thumbnails exist: library/thumbs/<id>.webp + index.json (bun run thumbs); src/app/thumbs.ts thumbUrl(catalogue type) gives the URL (null if none). Panel grid still pending, left open.
- 2026-12-21T02:17:45.160Z claude-ui: UI design for the picture grid: docs/ui-menus.md §4 + docs/ui-mockups/mock-3-furniture-library.png (needs catalogue thumb field; plan step 10).
- 2026-12-21T02:19:47.891Z claude-ui: taken
- 2026-12-21T07:20:15.994Z claude-ui: Implemented (docs/ui-menus.md step 10): new src/app/library.ts — Furniture tab with search, category chips, Recently placed (last 3, localStorage), grouped 3-column picture grid from thumbs.ts thumbUrl() ('no picture' fallback), hover/focus preview (large picture, W×D×H, category, kit/built-in), drag a card onto the view to place it there, arrows move through the grid. [data-place] kept. Browser check in test/browser/editor.ts (menuKeys: picture src, drag-and-drop places a chair).
- 2026-12-21T07:20:16.043Z claude-ui: status: done
- 2026-12-21T07:20:16.043Z claude-ui: src/app/{library,panel,place,main}.ts, style.css; test:browser passes
