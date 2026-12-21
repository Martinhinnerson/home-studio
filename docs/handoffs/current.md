# Round 8 — inspector, keyboard, measured rows and room estimates
- #75 committed 4401632. Move → Repeat in row. Chrome on small-villa verified preview, spacing, validation, Escape, bindings, rotation, elevation, identities and one Undo. See 75.md.
- #69/70/73/74 share panel.ts and main.ts. Chrome stub picker verified Ctrl+S and Cmd+Shift+S output, invalid height rejection, Enter/Escape, multiline notes and accessible names. No real files written by the test.
- #71/72 File menu and help isolation in main.ts and shortcuts.ts. Chrome tested Enter, Tab, arrows, Escape and 375px viewport. See 71.md.
- #76 shared panel.ts and room geometry. Two interval sweeps measure rectangle union boundary. Reversed polygon, invalid outline, overlapping rectangles, live reshape and Undo checked. See 76.md.
- Integrated inspector, overlay and room tests in test:browser. Run bun test/browser/repeat-row.ts separately with sibling small-villa. Verify latest scoped checkpoint via git log and bun run handoff.
- #25 plan committed 44b21a5. #77–83 future viewer work, #84 naming study, #85 needs owner. Keep public fixtures only, no publication or push. Earlier HA comparison in docs/handover-check.md.
- #10 implemented and focused preview checks passed. CLI audit uses the same item footprint and symbol logic as the editor. Next agent-ready tasks remain in the queue. Claude owns #102.
