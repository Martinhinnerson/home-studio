---
id: 315
title: P6 · Repeatable agent modelling benchmarks
status: done
labels:
  - roadmap
  - agents
  - p1
  - agent-ready
  - np-first
created: 2026-12-22T18:29:35.695Z
by: codex
taken_by: claude-p6
taken_at: 2026-12-22T19:17:27.318Z
---

Product roadmap P6 · docs/product-roadmap.md. K1 and K2 retain overall priority.

## Scope and acceptance

Start with a public villa and P1 baseline. Add tracing, kitchen, hillside, fake HA commissioning and broken-project repair. Record correctness, unintended edits, operation count, response bytes, previews and time. Repeat deterministically without paid calls.

Apply the shared round two checks. Use public fixtures and record verification in the task log.

## Log

- 2026-12-22T19:17:27.318Z claude-p6: taken
- 2026-12-22T19:21:52.362Z claude-p6: Results: villa 10 calls/3 ops/9071 B; villa-since 10/3/7761 B (-14%); tracing 8/7/3828 B; kitchen 9/3/9099 B; hillside 9/3/3895 B; ha-commissioning 7/3/3569 B; repair 7/2/1667 B. All correct, 0 unintended edits, 1 plan preview each, 2-4 s each. Files: tools/bench-agent.ts, test/bench-agent.test.ts (~4 s), test/fixtures/bench/baseline.json, docs/agent-guide.md Benchmarks section.
- 2026-12-22T19:21:52.405Z claude-p6: status: done
- 2026-12-22T19:21:52.405Z claude-p6: bun tools/bench-agent.ts [scenario] [--json] [--update]; 7 scenarios, baseline in test/fixtures/bench/baseline.json, test/bench-agent.test.ts. Typecheck clean, full suite 2043 pass.
