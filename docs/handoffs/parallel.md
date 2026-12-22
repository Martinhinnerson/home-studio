# Parallel batch — complete
- Lead: a second Claude session, 2026-12-23. Landed on local main at a881411, not pushed.
- First slices, tasks stay open: #207, #209, #211, #224, #235, #236, #238, #270, #311. Done: #351, #354, #356, #359. Each task's log has its commit and what remains.
- Verified on a881411: typecheck, 2344 unit tests, all 65 browser suites.
- Not verified: a real touch screen, a real MCP client session calling the tools, PDF underlays.
- Next ideas: recipes as an MCP tool, a proposal review view in the editor (#236), marks in 3D and site views (#235), drawing set (#352, claimed by an earlier plan but not started).
- Owner decisions: saved named groups in the house file (#209).
- New batches: `bun run worker start <id> --by <name>`, then `bun run land <branch> -m "..." --browser`.
