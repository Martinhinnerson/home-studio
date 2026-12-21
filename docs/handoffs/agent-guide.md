# A12 — complete
- Goal: short agent guide plus a transcript test. Files: docs/agent-guide.md (128 lines), test/agent-transcript.test.ts, one line in AGENTS.md "Work and verify". No src/ changes.
- Guide examples were run on a copy of small-villa; outputs are trimmed with `…`. Refresh them if output formats change.
- Test replays inspect → query → edit --preview → --write --expect → query violations → stale (exit 3) → re-inspect → retry on a temp copy of test/fixtures/editor/house.yaml. Sums stdout+stderr bytes per call; `VERBOSE=1 bun test test/agent-transcript.test.ts` prints the table.
- Measured 2072 B over 9 calls (330, 174, 55, 487, 174, 253, 106, 330, 163). Budget 3500 B, and under half of (house file + preview PNG).
- Limits: fixture house is only 475 B, so the "whole file" baseline is weak there; the PNG baseline carries the check. Image tokens and the missing-model case are not measured. Preview PNG bytes are not in the budget (they are a file, only read on demand).
- Tasks filed (by claude-guide): #27 stale error should carry current revision; #28 preview --focus room key under iso gives an obscure error; #29 query violations exit code 0 with problems; #30 edit --json rejected as invalid arguments.
- Verified: bun test test/agent-transcript.test.ts; typecheck and full bun test (see lead note).
