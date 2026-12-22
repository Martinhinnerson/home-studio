# claude-workflow — complete: tooling for parallel agents
- Goal: shared task claims, compact handoff, worker start, land, machine-wide check slots. Never touch the main checkout by hand.
- Files: src/tasks/repo.ts, src/tasks/store.ts, src/cli/task.ts, tools/{handoff,worker,land,check-tree,slots,run-checks,checkpoint}.ts, test/agent-tools.test.ts, docs.
- Decisions: the slot queue is SQLite (atomic takeover from a dead process); land checks an exported copy like checkpoint; old worktrees share claims only once they have this commit.
- Verified: see the commit; tests use temporary repositories only.
- Next: land this branch, then use `bun run worker start` for new workers.
