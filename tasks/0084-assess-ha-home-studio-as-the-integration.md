---
id: 84
title: Assess ha-home-studio as the integration repository name
status: done
labels:
  - ha
  - agent-ready
  - p2
created: 2026-12-21T14:55:17.514Z
by: codex
taken_by: claude-naming
taken_at: 2026-12-21T17:12:32.826Z
---

From #25. Inventory sibling references, release URLs, HACS metadata, workflows, docs, example discovery, install and update paths. Compare repository-only rename with keeping ha-house3d. Propose compatibility aliases, migration tests and rollback. Preserve house3d integration domain, card identifiers and dashboard YAML. Deliver a recommendation only.

## Log

- 2026-12-21T17:12:32.826Z claude-naming: taken
- 2026-12-21T17:13:13.139Z claude-naming: Recommendation (docs/naming-ha-home-studio.md): nothing is published yet, so naming the repo ha-home-studio at first publish is cheap; pick (b) if wanted, keep domain/card ids/static path/YAML, never (c). First add sibling discovery accepting both names (env var, ../ha-home-studio, ../ha-house3d), derive workflow checkout paths from the repo name, fix schema $id owner. Test HACS rename once in a test HA. Rollback: rename back, no data migration. #85 untouched.
- 2026-12-21T17:13:13.186Z claude-naming: status: done
- 2026-12-21T17:13:13.186Z claude-naming: docs/naming-ha-home-studio.md
