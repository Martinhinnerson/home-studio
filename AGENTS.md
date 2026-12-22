# Home Studio

Claude Code and Codex share this file. Keep instructions here. Read the user's current direction first.

## Start or resume

1. Run `bun run handoff` from the repository root. Read the lead checkpoint in docs/handoffs/current.md and the relevant worker note. Compare with git status and scoped diffs. A checkpoint describes a moment in time. Recheck files before continuing.
2. Find the assigned row in docs/editor-tasks.md and its acceptance check. Read docs/editor-plan.md only for relevant decisions. Follow docs/plan.md project rules. Avoid touching concurrent work. Agree on file ownership when working in parallel.
3. Before substantial work, record task, scope and first verification in your checkpoint. Lead owns current.md. Each concurrent worker uses docs/handoffs/<task-id>.md. Keep each note under 30 lines. Refresh after each tested change, before costly operations and at least every ten tool calls when a counter is unavailable. Merge finished worker results into the lead note.

## Pause and transfer

At the first low-context or low-usage warning, at roughly 20% remaining if shown, or when the next step plus verification might outlast the remaining budget, pause implementation. Do not start a new task. Ask active workers to checkpoint and stop. Save a concise note using docs/handoffs/template.md. Include exact next action, paths, verification actually run, outstanding risks and concurrent changes. Never guess a test result. Leave edits in place. Run `bun run handoff` to check the note. Tell the user the checkpoint path and pause for the next agent. Respect an immediate stop request immediately.

On automatic compaction, recover from the last checkpoint and any local snapshot, refresh the note and pause before further implementation unless the user has asked to resume. On explicit resume use the latest user request. If context counters or hooks are unavailable, checkpoint between small assignments. Do not rely on chat history, private reasoning, or hidden memory. Never put personal house data, tokens, private paths or transcripts into handovers. Never push. Commit each finished, verified task on its own with `bun run checkpoint -m "..." [--browser] <its paths>`: it tests exactly those paths in an isolated copy and commits locally only if they pass. Leave other agents' unfinished files uncommitted. A handover should leave only work in progress uncommitted, each piece named in a worker note.

## Work and verify

- When parallel work is requested, choose a lower-cost model for simple assignments (for example GPT-6 Luna when available). Reserve stronger models for complex implementation and integration.

- Bun and TypeScript. Run `bun run dev` for the local editor. Try /?example=small-villa&view=plan. Examples come from sibling ha-house3d/examples or HOME_STUDIO_EXAMPLES. Use test/fixtures/editor/house.yaml for standalone checks.
- Run relevant `bun test test/<file>.test.ts`, `bun run typecheck`, then `bun test` (parallel, about 6 s). For UI changes run `bun run test:browser` or one suite, `bun run test:<name>`, with installed Chrome or CHROME_PATH. Browser tests import from test/browser/guard.ts (deadline, step timeouts, Chrome cleanup); never wait without a limit. `checkpoint --browser` runs the suites that cover the changed paths (tools/browser-suites.ts; add a row for a new suite), `--browser=all` every suite. See docs/testing.md. Separate any environmental failure from product bugs. Start Chrome only through src/cli/chrome.ts (launchChrome/closeChrome); never kill a Chrome you did not start. Never run browser checks or PNG previews from a sandboxed shell: Chrome aborts at launch there and macOS shows the owner a crash dialog (#167). The launcher refuses when CODEX_SANDBOX=seatbelt; if your sandbox sets something else, run browser work outside it.
- Prefer compact `bun src/cli/main.ts inspect <file>`, then --fields or --id. Use `preview <file> --fast --out <new.png>` for visual checks. Use edit --help and dry runs before writes. Do not change the owner's house or publish to HA without authorization.
- Editing a house as an agent: follow docs/agent-guide.md (inspect, query, edit --preview, --write --expect, verify).
- Preserve YAML comments, identities, units, HA bindings and export compatibility. No house-specific constants. Protect edits before adding features. Keep request-specific changes isolated.

## Task list

- The owner's tasks, issues and ideas are Markdown files in `tasks/` (see tasks/README.md); the dev editor's Tasks button adds them.
- Find work with `bun run task next --by <name>` (takes the oldest open `agent-ready` task) or `bun run task take <id> --by <name>`. `bun run task list` shows the rest.
- Never take a task labelled `needs-owner`. Unattended runs take only `agent-ready` tasks.
- A taken task is yours alone; exit code 3 means someone else has it. `bun run handoff` lists taken tasks and recently changed files. Take over another agent's task (`--force`) only when the owner asks or its files have not changed for an hour; then read its worker note and keep its work.
- When you stop, write what you did or learned with `task note <id> "..." --by <name>`.
- When finished, `task done <id> --by <name> --commit <sha>` (or name the changed files in `--note`). Unwanted: `task drop <id> --by <name> --note "why"`.
- Questions for the owner are new tasks: `task add "..." -l needs-owner -l question --by <name>`.
