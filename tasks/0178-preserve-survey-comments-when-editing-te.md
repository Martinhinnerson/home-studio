---
id: 178
title: Preserve survey comments when editing terrain controls
status: done
labels:
  - terrain
  - agent-ready
created: 2026-12-22T12:26:59.517Z
by: codex
taken_by: codex-terrain-yaml
taken_at: 2026-12-22T12:27:06.225Z
---

Scratch Hillside repro: append # survey spot after the Rocky knoll flow entry and # measured bench after the Orchard bench h: 0 field. terrain.point.set and terrain.line.set discard both comments. Update existing YAML nodes in place and preserve comments and unchanged keys for both block and flow controls. Add focused regression cases. Scope src/core/ops/terrain.ts and its unit tests.

## Log

- 2026-12-22T12:27:06.225Z codex-terrain-yaml: taken
- 2026-12-22T12:28:43.657Z codex-terrain-yaml: status: done (commit 6022847)
