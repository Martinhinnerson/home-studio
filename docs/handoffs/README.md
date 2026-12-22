# Switching agents

Open the same checkout in Claude Code or Codex and say “Read AGENTS.md, run bun run handoff and resume from the lead checkpoint.” If using a ChatGPT session without filesystem access, supply the checkpoint and relevant files separately. Uncommitted files exist only in the working copy.

`bun run handoff` is a summary under 3 KB: branch, taken tasks, open notes, worktrees, latest commits and the last lead entries. `--full` prints all of current.md, every note name and every changed file.

The lead maintains current.md. A parallel worker writes a separate note following template.md (`bun run worker start` makes it). The first line must say active, paused, blocked or complete: the summary lists a note only while it says one of the first three. Do not name a note like an existing file in another case (readme.md is README.md on a Mac disk). Include concrete next steps even when a test fails. Update the lead note before switching tools. A worker note may be older than the lead summary.

Both project PreCompact hooks run tools/handoff.ts --snapshot. It records the current commit, branch and changed paths under ignored .handoff/ without copying source or conversation content. This supplements the human-readable note. Check project trust and hook settings in each host. Run bun run handoff to see the last snapshot path. A hard cutoff or disabled hook can skip a snapshot. Early written checkpoints are the primary transfer mechanism.

## Parallel workers

1. `bun run worker start 207 --by claude-controls` claims the task, makes `.claude/worktrees/207-claude-controls` with a branch from local main, installs, and starts the note. If a step fails, the claim is released.
2. The worker commits on its branch with `bun run checkpoint`. Tasks are shared: `bun run task` always uses the main checkout's `tasks/`, so a worker branch must not commit that folder.
3. The lead runs `bun run land 207-claude-controls -m "Shared controls (#207)" --browser`. Several branches become one commit. It checks the merge in a temporary worktree, then fast-forwards local main. It stops, changing nothing, on a conflict (files listed), a failed check, or when a file it would write has uncommitted work in the checkout that has main open. If main moves meanwhile it merges and checks once more. It never pushes, stashes or resets, and leaves the branch and its worktree in place.
