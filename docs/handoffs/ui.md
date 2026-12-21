# ui — menu audit and proposal (#20, #22, #23; design for #19, #21)

Owner: claude-ui. Scope: docs/ui-menus.md, docs/ui-mockups/ only. No src/ edits.
Status: proposal done. #20, #22, #23 taken by claude-ui with notes; not done (implementation pending).
Deliverables: docs/ui-menus.md (inventory, problems, structure, library, shortcuts, 12-step plan),
docs/ui-mockups/editor.html (?s=wall|item|library|show|plan-walls|file|help|empty), mockup.css, mock-1..9 PNGs,
bg-3d.jpg / bg-plan.jpg (clean canvas captures of the bungalow example).
Verification: mockups rendered in headless Chrome (playwright-core, file://); editor screenshots taken on
PORT=5199 HOME_STUDIO_HMR=0 (server stopped). No tests run: no code changed.
Next: implement plan steps when main.ts/panel.ts/viewport.ts/tools.ts are free; start with steps 1, 5, 6.
Risk: step 7 changes W→L and E→1; three test lines press 'w'. index.html/style.css had uncommitted
edits by another worker when audited.
