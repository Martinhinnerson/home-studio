# 396-trial — complete
- Goal: trial docs/agent-guide.md "Starting from a plan" on a made-up plan picture, then fix what it showed.
- Owner claude-trial396. Branch 396-claude-trial396, committed, not landed.
- Done: trial passed with one detour (capture adopt left check --strict failing, asset-missing: plan.png). Fixed:
  provenance source is no longer a file reference; guide steps 1-5; inspect `outer` and unknown-field message;
  `help <op>`; trace lists a door with no swing; underlay.set example path; inventory row 21.
- Verified: typecheck; unit files for trace, inspect, help, assets, underlay, capture, edit, certainty, bench. Steps redone in a new folder, same picture.
- Not run: full bun test, browser suites (no editor change).
- Filed: #677 (traced sizes a few cm off), #678 (traced walls not marked outer).
- Next: lead lands.
