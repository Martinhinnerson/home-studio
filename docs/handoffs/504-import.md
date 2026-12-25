# 504 — complete on branch 504-claude-lh3d504 (claude-lh3d504): not landed
- Goal: a Live Home 3D project (.lhzd) opens as a usable house, in the CLI and the editor.
- Done: src/io/livehome.ts (importer and report), src/io/xml-read.ts, `unpackOne` in src/io/archive.ts, `home-studio import`,
  File > Open file and drop (src/app/livehome-open.ts, main.ts, files.ts), Swedish, docs/agent-guide.md.
- Decisions: measurements are left unmarked (not `guessed`); rooms outside the walls stay rooms and are named in the report;
  stairs and furniture are left out because their sizes are only in 3D models; paths, contour lines and spot heights come in.
- The format was learnt from a prototype, not from a specification. Never run against a real .lhzd: only made-up fixtures.
- Verified: see the task's log. Not run: checkpoint, the full `bun test`, all browser suites (the landing runs them).
- Risks: main.ts, files.ts, sv.ts, index.html and archive.ts are shared with other work.
- Next: the owner tries a real project and says what is wrong; then sliding and double doors (another session), stairs.
