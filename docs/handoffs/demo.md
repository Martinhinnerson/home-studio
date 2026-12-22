# README and online demo — complete
- Goal: a public README, and a GitHub Pages site that runs the editor with the sample houses. Never push; the owner enables Pages.
- Owner: claude-readme. Files: README.md, docs/images/, tools/site.ts, .github/workflows/pages.yml, examples/{small-villa,bungalow}, test/browser/demo.ts, small URL edits in src/app/{files,main,tasks-panel,palette-picker,server}.ts.
- Decision: the same editor build; the site writes api/examples, api/features and api/palettes as plain files, and the page asks for them with relative URLs.
- Verified: `bun run test:demo`; a fresh clone without ha-house3d installs, builds the site and passes `bun test`.
- Next (owner): push, then Settings > Pages > Source: GitHub Actions. The workflow itself has not run on GitHub yet. Refresh pictures with `bun test/browser/demo.ts --shots DIR`.
