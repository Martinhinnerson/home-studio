---
id: 141
title: Tidy how house.init and site.set write the file
status: done
labels:
  - agent-ready
  - cli
  - p3
created: 2026-12-22T08:18:13.585Z
by: claude
taken_by: claude-yamlfmt
taken_at: 2026-12-22T08:18:37.733Z
---

From the rebuild (N5/N6). house.init on a file that holds only comments drops the comments and writes no format: 1. After site.set the whole site section is written as one long YAML line (about 6 KB). Keep leading comments, always write format: 1, and write the site section in normal block style like the rest of the file.

## Log

- 2026-12-22T08:18:37.733Z claude-yamlfmt: taken
- 2026-12-22T08:20:07.012Z claude-yamlfmt: status: done
- 2026-12-22T08:20:07.012Z claude-yamlfmt: house.init keeps leading comments on a comments-only file and always writes format: 1 (initHouse sets format first; addMissing's empty-file path keeps existing text). site.set writes a new site section in block style: afterIndicator makes a top-level section (parent path []) a block when it is a non-empty map; nested small maps unchanged. Files: src/core/document.ts, src/core/edit-ops.ts (format line only), test/yaml-write.test.ts (new), test/app-commands.test.ts (expectation now includes format: 1). Typecheck clean; bun test --parallel=4: 1708 pass, 0 fail. Not committed.
