---
id: 15
title: Card catalogue thumbnails and index.json without Blender
status: done
labels:
  - integration
  - idea
created: 2026-12-20T21:55:52.237Z
by: claude
taken_by: claude-tasks2
taken_at: 2026-12-21T02:13:46.054Z
---

The Add catalogue's pictures were rendered in Blender. Render them from library/kenney with the 3D preview.

## Log

- 2026-12-21T02:12:36.262Z claude-thumbs: taken
- 2026-12-21T02:12:36.431Z claude-thumbs: Same-style thumbnails now exist without Blender for all 120 kit models: library/thumbs/kenney/<name>.webp, indexed in library/thumbs/index.json under 'kenney:<name>' (256px, transparent, three-quarter). ha-house3d's card could read that index (id -> file) and use these instead of library/kenney/thumbs/*.webp; regenerate with 'bun run thumbs' here and copy the folder. Not changed in ha-house3d; task left open.
- 2026-12-21T02:13:46.054Z claude-tasks2: taken
- 2026-12-21T02:18:07.378Z claude-tasks2: Added ha-house3d scripts/catalogue_thumbs.py (copies library/thumbs/kenney/*.webp byte for byte to frontend/furniture/thumbs/, same webp format the card reads via index.json models[].thumb; no Pillow needed; --check lists stale/missing/orphan files, exit 1). Ran it: 120 thumbs replaced (192px -> 256px), index.json 'about' note only. ha-house3d tests pass (68). No preview query opens the Add catalogue (edit=on opens edit mode only), so it wasn't screenshotted; checked a contact sheet of copied thumbs instead.
- 2026-12-21T02:18:07.436Z claude-tasks2: status: done
- 2026-12-21T02:18:07.436Z claude-tasks2: ha-house3d scripts/catalogue_thumbs.py, frontend/furniture/thumbs/*, index.json
