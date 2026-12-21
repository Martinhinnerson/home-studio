# House answers (worker claude-house)

Task: apply the owner's answers to house tasks #1–#6 in the owner's house file (outside this repo).
Scope: the owner's house folder only; home-studio code only for a general bug (#4 maybe), with a test first.
Backup of the house folder and before/after images: in the session scratchpad (not in the repo).

Status
- #2, #3: accepted as they are; closed, nothing changed.
- #1 kitchen tiles → wall finish bands: in progress.
- #4 lamp lights at their fittings: todo.
- #5 one balcony: todo.
- #6 main roof as a `roofs:` entry: todo.

Notes
- `bun src/cli/main.ts preview` (iso) currently fails while another worker's src/app/server.ts imports a file not yet added;
  screenshots were taken from a scratch copy of the tree with that file stubbed.
