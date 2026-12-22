# Tasks

The local task list: one Markdown file per task (`0007-wall-drag-snaps-wrong.md`), YAML front matter
(id, title, status open|taken|done|dropped, labels, created, by, taken_by, taken_at, context), the
description, then a `## Log` of timestamped notes. Screenshots are `files/<id>-<n>.png`.

- Add: the Tasks button in the editor (`bun run dev`, development mode only), or `bun run task add "title" -l bug`.
- Agents: `bun run task --help`. Labels: bug, idea, question, agent-ready, needs-owner.
- Agents only take `agent-ready` tasks unattended, and never `needs-owner` ones.
- `bun run task` in any git worktree uses the main checkout's `tasks/`, so claims and ids are shared (`HOME_STUDIO_TASKS=<folder>` overrides).
- `.ids/` and `.locks/` are bookkeeping and not committed.
