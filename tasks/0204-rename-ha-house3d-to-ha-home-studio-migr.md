---
id: 204
title: "Rename ha-house3d to ha-home-studio: migration plan"
status: open
labels:
  - ha
  - needs-owner
created: 2026-12-22T17:51:42.294Z
by: claude
---

From #85 (owner: rename it; only the owner's HA uses it). Plan before doing: repository folder and package names, README/docs, the HA integration domain (house3d -> home_studio) with a config-entry migration, the card element names (custom:house-3d-card) and the owner's dashboard YAML, the /Volumes/config install path, rollback. Local changes can be made and tested; the HA side needs the owner's go-ahead at publish time. No git remote changes.

## Log

