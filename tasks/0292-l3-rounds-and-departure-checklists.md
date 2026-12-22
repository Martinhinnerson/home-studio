---
id: 292
title: L3 · Rounds and departure checklists
status: done
labels:
  - roadmap
  - dashboard
  - p1
  - agent-ready
  - dashboard-first
created: 2026-12-22T18:17:48.682Z
by: codex
taken_by: claude-l3
taken_at: 2026-12-22T19:22:42.572Z
---

Dashboard plan L3 in docs/dashboard-plan.md. K1 and K2 retain overall priority.

Build configurable Leaving, Bedtime and Returning checklists grouped by room. Start with a synthetic state evaluator independent of L1. Link exceptions to the plan and expose a preset to L9.

## Acceptance

Show an open kitchen window, garage light and unavailable office contact. Resolve the window in place. Back restores the list. Stale or missing readings prevent an all-clear. Navigation never operates devices.

Use public fixtures and fake HA. Preserve the existing card layout and test the dashboard with Studio closed.

## Log

- 2026-12-22T19:22:42.572Z claude-l3: taken
- 2026-12-22T19:28:42.227Z claude-l3: Repo choice: L3 runtime lives in ha-house3d (card, works with Studio closed, dashboard-plan 'Studio owns view definitions, HA integration owns runtime'); home-studio holds only tests, fixtures and the browser suite. Files (ha-house3d/custom_components/home_studio/frontend): home-studio-rounds-core.js (pure evaluator: Leaving/Bedtime/Returning by room, verdicts ok/exception/unknown/missing/stale, stale or lost connection and empty list never all-clear, Resolved tracker keeps rows in place, normalizePreset/leavingHomePreset/ROUNDS_PRESET_FIELDS/suggestItems = the L9 preset, representation list, layer rounds), home-studio-rounds.js (panel, list/detail, Back restores list, tab, scroll and camera; no service calls), home-studio-card.js (Layers → Rounds, rounds config, hass feed), preview/preview.html (rounds=<kind> fake states). home-studio: test/rounds.test.ts (11), test/browser/rounds.ts, test/fixtures/rounds/states.json, tools/browser-suites.ts row. Verified: bun test 2086 pass; pytest 36 pass; browser suite rounds passes on small-villa fixture with fake hass, callService spy empty; screenshots /private/tmp/claude-501/s/845783778423/scratchpad/l3/. bun run typecheck fails only on another worker's src/cli/main.ts importing missing ./health.ts. Not done: no explicit action button (view only), no 3D marker per item.
- 2026-12-22T19:28:42.265Z claude-l3: status: done
- 2026-12-22T19:28:42.265Z claude-l3: L3 done in ha-house3d card + home-studio tests; see task notes. Files: ha-house3d frontend home-studio-rounds-core.js, home-studio-rounds.js, home-studio-card.js, preview/preview.html; home-studio test/rounds.test.ts, test/browser/rounds.ts, test/fixtures/rounds/, tools/browser-suites.ts
