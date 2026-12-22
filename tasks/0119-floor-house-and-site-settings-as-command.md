---
id: 119
title: Floor, house and site settings as commands, and the House panel can add missing keys
status: done
labels:
  - agent-ready
  - format
  - p1
created: 2026-12-22T07:07:36.378Z
by: claude
taken_by: claude-settings
taken_at: 2026-12-22T07:08:45.875Z
---

From the house rebuild (G03). No command sets a floor's facade, plinth start (facade_from), cut height or knee-wall ceiling; the house's language and defaults; or site grade, plot and centre. Add floor.set, house.set and site.set with validation, and let the House panel add a key a floor doesn't have yet. See ~/Projects/home/tools/floorplan/studio/rebuild/GAPS.md G03.

## Log

- 2026-12-22T07:08:45.875Z claude-settings: taken
- 2026-12-22T07:15:36.219Z claude-settings: status: done
- 2026-12-22T07:15:36.219Z claude-settings: floor.set/house.set/site.set + house.init seed in src/core/ops/settings.ts, commands.ts; House panel routes floor keys via floor.set and has an Add setting menu; tests test/core-settings.test.ts, test/browser/settings.ts. Checkpoint not run clean: shared tree has other workers' uncommitted files.
