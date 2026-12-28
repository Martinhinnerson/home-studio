complete — save-review (claude-savereview), branch save-review-claude, a review with proposals: no product code changed

- Task: why Save does not reach the opened file; a saving model; computer and Home Assistant in step.
- Delivered: docs/saving-and-sync.md (findings, table, model, comparison, plan, decisions). Tasks #800 to #819: #800 and #801 are small wording bugs (agent-ready), the rest needs-owner.
- Main finding: a draft restored after a restart loses its file (plain folder or single file), keeps the folder's name in the title, and Save opens the browser's Save as window. Also: houses from the dev server's list are read-only; browsers without file access keep the house in the browser.
- Ran: throwaway headless Chrome scripts through test/browser/guard.ts (pickers replaced by stand-ins on the browser's private file system; 16 runs), two small probes of the difference list and the merge, `bun test test/ha-draft.test.ts` (7 pass). Mock pictures: 13 PNG in the session scratchpad, save-review/.
- Not run: Safari, Firefox, phone, installed app, the Home Assistant panel, real permission windows; no unit or browser suites beyond the one above (no product change). No Home Assistant was contacted.
- Risks: none to merge (one new document and this note).
- Next: the owner answers the six decisions on the first page of the document; then tasks S3, S5, S4, S6 and H1 to H3.
