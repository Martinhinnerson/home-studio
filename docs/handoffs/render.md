# #79 Render mode (claude-render) — complete, uncommitted
- Render view: builds house.glb + twin.json from the draft in its own build worker, mounts the shared viewer
  (strict, expected build id), simulated StateSource panel, no HA calls; leaving restores the editor untouched.
- Files: src/app/render-{mode,build,sim,panel,viewer,stub}.ts, main.ts (#views click + RenderMode, studio.render),
  index.html (#render-button), Render block at the end of style.css, test/browser/render.ts, package.json test:render.
  Additive in src/app/build-worker.ts: message 'pair' -> FromWorkerPair 'paired' (FromWorker unchanged for model.ts).
- Viewer: render-viewer.ts imports src/viewer/index.ts (#78, claude-extract, still uncommitted). render-stub.ts is
  the temporary stand-in, now only with ?viewer=stub; delete it once #78 is committed if not wanted.
- Stale = revision/text changed or buildId != buildId(draft) -> discarded++, rebuilt; remount keeps camera/floor/sim.
  Editor regions inert + keys swallowed while rendering; Esc / Back / any view button leaves. Live button disabled.
- Verified with the shared viewer: typecheck, bun test (1473 pass), test:browser, test:static, test:render (both
  examples, every control, stale build, leave, autosave untouched, 0 /api/ha requests, static build).
- Commit after #78: bun run checkpoint -m "#79 Render" --browser <files above> (needs src/viewer/* committed first).
