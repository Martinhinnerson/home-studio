---
id: 304
title: N1 · Portable .hstudio project archives
status: done
labels:
  - roadmap
  - projects
  - p1
  - agent-ready
  - np-first
created: 2026-12-22T18:29:35.254Z
by: codex
taken_by: claude-n1
taken_at: 2026-12-22T19:14:39.390Z
---

Product roadmap N1 · docs/product-roadmap.md. K1 and K2 retain overall priority.

## Scope and acceptance

Round-trip a folder with commented YAML, GLBs, textures, palettes, references and views through a versioned archive. Open in Safari without folder access. Reject unsafe paths, oversized expansion and missing required entries before replacing a draft. Exclude credentials.

Apply the shared round two checks. Use public fixtures and record verification in the task log.

## Log

- 2026-12-22T19:14:39.390Z claude-n1: taken
- 2026-12-22T19:18:15.436Z claude-n1: N1 done. Format: .hstudio = zip (stored/deflate via CompressionStream, no ZIP64/encryption) with hstudio.json manifest {format,version:1,house,files} first. Files: src/io/archive.ts, src/io/project-deps.ts (pure, reusable for N4), src/cli/archive.ts (pack/unpack), src/app/files.ts + main.ts + index.html (File menu Open/Export project archive), src/app/project-files-api.ts + server.ts (/api/project-files), test/archive.test.ts, test/browser/archive.ts (suite registered). Verified: typecheck clean; bun test 2030 pass; browser archive suite exports an example, opens it with showOpenFilePicker removed (Safari path), damaged archive leaves draft intact.
- 2026-12-22T19:18:15.474Z claude-n1: status: done
- 2026-12-22T19:18:15.474Z claude-n1: Portable .hstudio archives: src/io/archive.ts, src/io/project-deps.ts, src/cli/archive.ts, File menu export/open, test/archive.test.ts, test/browser/archive.ts. typecheck clean, 2030 tests pass, browser round trip ok. Not committed.
