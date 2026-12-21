# thumbs — complete
- Goal: catalogue thumbnails without Blender (tasks #19, #15). Owner: claude-thumbs.
- Files: tools/thumbs/thumbs.ts, src/app/thumbs.ts, test/thumbs.test.ts, library/thumbs/ (146 webp + index.json), package.json `thumbs` script.
- `bun run thumbs [--force] [--only id,..] [--check] [--sheet out.png]`: draws stale entries in one headless Chrome session (own camera/light, builder via window.studio), 256px webp, transparent.
- Ids: catalogue type ("sofa") or "kenney:<name>" (120 kit models). Old Blender thumbs in library/kenney/thumbs are untouched.
- Hash = item + glb bytes + src/geom + src/io + thumbs.ts: any builder change re-draws everything (~7 s).
- Tests: `bun test test/thumbs.test.ts` (Chrome test skipped without Chrome).
- Panel: `thumbUrl(c.type)` -> <img src loading=lazy width=64 height=64> (null -> no image/fallback). Kit models: thumbUrl('kenney:'+name).
