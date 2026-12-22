---
id: 176
title: Show terrain and garden edits in CLI Site before-and-after previews
status: taken
labels:
  - terrain
  - agent-ready
created: 2026-12-22T12:26:53.251Z
by: codex
taken_by: codex-hillside-preview
taken_at: 2026-12-22T12:26:59.300Z
---

Hillside repro: pipe [{"op":"ramp.set","ramp":"Lower approach","width":1.85}] into home-studio edit examples/hillside-house/house.yaml --preview <new.png> --view plan --floor site. The preview rejects site as an unknown floor, but the standalone preview accepts it. Omitting --floor instead frames the entry floor, hiding the ramp edit. Accept site, preserve shared framing across both images and show changed ramps, garden features and terrain controls. Cover explicit Site, site-only default, and mixed floor/site edits. Keep floor previews and dry-run behavior compatible. Coordinate around Claude-owned terrain render files.

## Log

- 2026-12-22T12:26:59.300Z codex-hillside-preview: taken
