# Lead (Claude) — round 6: ports from the old card editor, devices
- Committed through 6667da7: #13 #40 #45–#52 #62 and the Codex batch. All checks green at each commit (bun run checkpoint --browser).
- Owner direction: a good modelling program and editor; reuse the old HA card editor where it is good (docs/house3d-reuse.md lists ports #52–#60).
- Workflow: commit each finished, verified task alone with `bun run checkpoint -m "..." [--browser] <paths>`. When shared files mix finished and unfinished work, wait and commit the finished set together. Never run git rm/add yourself while others commit.
- Active workers (task taken, note in this folder):
  - plan2.md, claude-plan2 (Sonnet): #53 plan style, #54 grid shader. plan.ts, plan-items.ts, overlay.ts, grid.ts.
  - polish.md, claude-polish (Sonnet): #63 washed-out colours, #64 library models in Furniture, #65 door/window polish, #58 recent colours. look.ts, materials.ts, library.ts, catalogue.ts, tool-opening-*.ts, tool-paint.ts.
  - devices.md, claude-devices: #38 lamps, devices and sensors in the editor. edit-ops.ts, commands.ts, tool-devices.ts, plan-devices.ts, small panel/inspector hooks.
  - claude-handover (Sonnet): #32 compare the new build with the deployed card; read-only, never publishes; writes docs/handover-check.md.
- Next: #55 plan glide, #56 AO, #57 user dimensions, #59 changes list, #60 touch gestures, #37 floor build-up, #10 cleanup. Owner: #25, #41, #61; the cutaway default (whole walls only, or always).
