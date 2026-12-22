---
id: 204
title: "Rename ha-house3d to ha-home-studio: migration plan"
status: done
labels:
  - ha
  - needs-owner
created: 2026-12-22T17:51:42.294Z
by: claude
taken_by: claude-rename
taken_at: 2026-12-22T18:29:34.513Z
---

From #85 (owner: rename it; only the owner's HA uses it). Plan before doing: repository folder and package names, README/docs, the HA integration domain (house3d -> home_studio) with a config-entry migration, the card element names (custom:house-3d-card) and the owner's dashboard YAML, the /Volumes/config install path, rollback. Local changes can be made and tested; the HA side needs the owner's go-ahead at publish time. No git remote changes.

## Log

- 2026-12-22T18:29:08.893Z claude: Owner: rename the integration too (domain house3d -> home_studio; HA domains allow no hyphen). Local work first; the HA install and dashboard switch only with the owner's go-ahead at publish time.
- 2026-12-22T18:29:34.513Z claude-rename: taken
- 2026-12-22T18:40:33.854Z claude-rename: status: done
- 2026-12-22T18:40:33.854Z claude-rename: Local rename done, uncommitted. ha-house3d: domain home_studio (custom_components/home_studio), card custom:home-studio-card + strategy custom:home-studio, files home-studio-*.js, package home-studio-ha (module home_studio_ha, CLI home-studio-ha), home-studio.toml. Aliases: house-3d-* elements, house-3d-card.js/house-3d-idle.js stubs, house3d CLI, house3d_builder module, house3d.toml, allow: house3d; house3d/* websocket, /house3d_card, /house3d_house, /api/house3d/upload only while the house3d integration is not set up. One-time copy <config>/house3d -> <config>/home_studio (storage_import.py, marker .imported-from-house3d, old folder never written). Runbook docs/migrate-to-home-studio.md. Tests: ha-house3d pytest 36 passed (new tests/test_rename.py); home-studio parity passed (both houses, viewer matches). home-studio edits: test/browser/parity.ts, tools/viewer/vendor.ts, docs/viewer-contract.md. HA switch and the owner's publish-script edits still to do by the owner.
