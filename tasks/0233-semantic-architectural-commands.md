---
id: 233
title: Semantic architectural commands
status: done
labels:
  - roadmap
  - agents
  - planned
  - p3
created: 2026-12-22T17:54:45.801Z
by: codex
taken_by: claude-d1
taken_at: 2026-12-22T19:55:38.801Z
---

Product roadmap D1 in docs/product-roadmap.md. Support centring a window, placing a sofa against a room wall facing a TV and matching a pad to a floor. Reuse A2 and #158 operations. Return candidates on ambiguity and reject impossible placements.

Use the shared acceptance checks for this track. Deliver the first independently testable slice and track remaining scope before closing.

## Log

- 2026-12-22T19:55:38.801Z claude-d1: taken
- 2026-12-22T23:03:10.547Z claude-d1: First slice done (uncommitted, for the lead to commit): `home-studio do <house> centre-window|against|match-pad` plans ordinary edit ops (opening.move/opening.add, move+turn, terrain.line.set/add) and stages them through stageCommands. Dry run by default, --ops prints the ops only, --write --expect commits. Exit 5 ambiguous with candidates, 6 impossible with the reason. Files: src/cli/semantic.ts, src/cli/do.ts, main.ts (2 lines), test/semantic-commands.test.ts, test/fixtures/semantic/house.yaml, docs/agent-guide.md section. Remaining D1 scope: (1) not yet exposed as edit-batch ops or in the editor UI; (2) match-pad uses the outer-wall bounding box, not an L-shaped outline, and has no slab-depth offset; (3) against covers walls only, with no corners and no item-to-item 'next to' or 'centre in room'; facing uses the target's front direction only; (4) centre-window centres within a single face run, with no 'evenly space N windows' or 'align with the window above'; (5) a semantic command is not yet recorded in the revision history, so undo restores the ops, not the intent; (6) wall faces are sampled at 1 cm, so expect about 1 cm precision on curved or odd outlines.
- 2026-12-22T23:03:10.634Z claude-d1: status: done
- 2026-12-22T23:03:10.634Z claude-d1: Changed files: src/cli/semantic.ts src/cli/do.ts src/cli/main.ts test/semantic-commands.test.ts test/fixtures/semantic/house.yaml docs/agent-guide.md (not committed)
