---
id: 140
title: Devices use library models instead of boxes
status: done
labels:
  - agent-ready
  - editor
  - p2
created: 2026-12-22T08:18:13.555Z
by: claude
taken_by: claude-devmodel
taken_at: 2026-12-22T08:18:37.686Z
---

From the rebuild (N4). device.add/set take no model, so devices draw as boxes although library models exist for them. Add a model key (lib:<id> or a house model) to device.add/set, the schema and the builder, using the same path as items. Keep it simple: no new options beyond the model.

## Log

- 2026-12-22T08:18:37.686Z claude-devmodel: taken
- 2026-12-22T08:21:54.015Z claude-devmodel: status: done
- 2026-12-22T08:21:54.015Z claude-devmodel: device.add/set model key (lib:<id> or .glb), refused if unknown; Model field in Properties; files: src/core/edit-ops.ts src/app/commands.ts src/app/panel.ts docs/format.md test/devices-commands.test.ts test/browser/devmodel.ts tools/browser-suites.ts
