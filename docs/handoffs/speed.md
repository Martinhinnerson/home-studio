# speed (#102) — complete, awaiting lead commit
- Goal: checkpoint under ~90 s, no test can hang. Worker: claude-speed. Details and timing tables: docs/testing.md.
- Added test/browser/guard.ts (deadline, step limits, cleanup on timeout/signals; all browser tests import chromium/serveEditor/track from it) and build.ts (per-run app/viewer builds, no shared out/).
- tools/checkpoint.ts now runs typecheck, `bun test --parallel=4`, and browser suites side by side with a time limit each (tools/run-checks.ts); suites are chosen by changed paths from tools/browser-suites.ts; `--browser=all`, `--as`. `bun run test:browser[:all]` = tools/browser.ts.
- viewer.ts "hang": 30-60 s software-WebGL first frame per high-quality mount x 20. Default now low quality, 5 mounts, one step per mount; VIEWER_QUALITY=high / VIEWER_REPS=20 for the full run.
- Test servers have hot reload off (late FSEvents reloaded the page mid bugs.ts).
- Uncommitted files of mine: tools/{checkpoint,browser,browser-suites,run-checks}.ts, package.json, AGENTS.md, docs/testing.md, test/browser/*.ts (all).
- Verification: see the final lines of docs/testing.md and the report; dry runs three times each.
- Risks: editor.ts planDims failed (5.02 vs 5 m) on the working tree while another agent edited tool-*.ts; passes at HEAD. Not mine.
