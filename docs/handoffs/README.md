# Switching agents

Open the same checkout in Claude Code or Codex and say “Read AGENTS.md, run bun run handoff and resume from the lead checkpoint.” If using a ChatGPT session without filesystem access, supply the checkpoint and relevant files separately. Uncommitted files exist only in the working copy.

The lead maintains current.md. A parallel worker writes a separate note following template.md. Include concrete next steps even when a test fails. Update the lead note before switching tools. A worker note may be older than the lead summary.

Both project PreCompact hooks run tools/handoff.ts --snapshot. It records the current commit, branch and changed paths under ignored .handoff/ without copying source or conversation content. This supplements the human-readable note. Check project trust and hook settings in each host. Run bun run handoff to see the last snapshot path. A hard cutoff or disabled hook can skip a snapshot. Early written checkpoints are the primary transfer mechanism.
