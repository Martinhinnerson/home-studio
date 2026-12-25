# Naming: ha-home-studio for the integration repository (task #84)

Recommendation only; the owner decides in #85.

## Recommendation

- Neither repository has a GitHub remote yet and nothing is published. A rename today costs
  no users anything. Once a HACS release exists, the cost moves to each installed user.
- If the owner wants the name, pick option (b): name the repository `ha-home-studio` at first
  publish. Keep the `house3d` domain, the card ids, the static path and the dashboard YAML.
- Do not pick (c). It breaks every dashboard and saved config entry for a cosmetic gain.
- If the owner is undecided, (a) is safe: the name can still change later.
- Whichever name is chosen, make sibling discovery accept both names first (below). That is
  cheap and makes the later decision reversible.

## Inventory (grep, excluding .git, node_modules, out, lockfiles)

Files / lines, ha-house3d repo | home-studio repo:

| String | ha-house3d | home-studio |
|---|---|---|
| `ha-house3d` (the repository name) | 17 / 42 | 60 / 102 |
| `home-studio` | 27 / 112 | 62 / 121 |
| `house3d_builder` (Python package) | 15 / 25 | 16 / 16 (docs and comments) |
| `house-3d-card` (element, file names) | 23 / 65 | 6 / 6 |
| `house3d_card` (static path) | 4 / 4 | 0 |
| `custom:house...` (dashboard YAML card type) | 9 / 17 | 0 |
| `house3d` (domain, CLI, config file, env vars) | 76 / 402 | 77 / 135 |

Only the first row changes under (b). The rest belong to (c).

References to the repository name that matter, by kind:

- **Sibling discovery, home-studio side (paths of the form `../ha-home-studio/examples`).**
  - `AGENTS.md` line 21.
  - Tests: `test/floor-units.test.ts`, `test/app-model.test.ts`, `test/cli-query.test.ts`,
    `test/core-document.test.ts`, `test/core-normalize.test.ts`, `test/export-ifc.test.ts`,
    `test/io.models.test.ts` and `test/site-examples.test.ts` hard-code
    `Projects/ha-home-studio` or `../ha-home-studio`.
  - `test/migrate.test.ts` uses `$schema=../ha-home-studio/schema/...`, and `src/migrate/house3d.ts`
    rewrites that string.
  - `docs/agent-guide.md` has a `cp ../ha-home-studio/examples/...` line.
  - `test/site-ref.ts` and `test/floor-ref.ts` take the directory as an argument. They are fine.
- **Sibling discovery, ha-house3d side (default `../home-studio`).**
  - `builder/house3d_builder/studio.py` (label "next to ha-house3d" is a string only; the path
    is `dirname(REPO)/home-studio`), `config.py`, the `house3d.toml` `studio =` key and the
    `HOUSE3D_STUDIO` variable.
  - `tests/test_studio.py` and `scripts/build-demo.sh`.
- **HACS and manifest.**
  - `hacs.json` has no repository URL (name "House 3D").
  - `manifest.json` `documentation` and `issue_tracker` point at the repository. The
    `codeowners` entry is the owner's handle and is unaffected.
  - README line 15 and `docs/getting-started.md` lines 24 and 74 give the HACS custom
    repository URL and the `git clone` URL.
  - The card links to `.../ha-home-studio#describe-your-own-house`
    (`frontend/house-3d-card.js:1042`) and `.../blob/main/docs/dashboard.md`
    (`house-3d-strategy.js:67`). `scripts/demo-index.html:60` links to the repository.
  - `CHANGELOG.md` line 41 states the link target. The release URLs appear nowhere yet.
- **Workflows (`checks.yml`, `demo.yml`, `validate.yml`).**
  - `working-directory: ha-house3d` and `path: ha-house3d` check the repository out in a
    directory with that name, with home-studio beside it.
  - The home-studio repository comes from the variable `HOME_STUDIO_REPOSITORY`, which does
    not depend on the integration's name.
  - `validate.yml` (hassfest and HACS) reads the repository from the GitHub context, so it
    follows a rename.
- **Docs.**
  - Prose mentions: ha-house3d's `docs/plan-editor-and-library.md`, `docs/roadmap.md` and the
    deploy skills; home-studio's `docs/plan.md` (line 44, the naming caveat), `format.md`,
    `ifc.md`, `handoffs/*`, source comments and task files.
- **Stale value found.** `schema/house.schema.json` `$id` reads
  `https://github.com/house3d/ha-house3d/schema/...`. That is a different owner from the
  manifest. Fix it in any option.

## Options

| | (a) keep ha-house3d | (b) rename repository only | (c) also rename user-facing names |
|---|---|---|---|
| New install | Custom repository URL `.../ha-home-studio` | URL `.../ha-home-studio` | Same as (b), and the new domain is a new integration |
| Existing install, update | Unchanged | GitHub redirects web, git and API URLs, so HACS usually keeps updating. Verify by a test install. The safe path is to remove the custom repository and add the new URL, then update. `custom_components/house3d` and the config entry stay put. | A new domain means a new config entry, a new `custom_components` directory, and entities and storage that are migrated by hand |
| What breaks | Nothing | Hard-coded sibling paths, workflow checkout names, the clone and URL docs. A redirect is lost if a new repository ever takes the old name. | Everything in (b), plus every dashboard (`custom:house-3d-card`), the `/house3d_card` resource URL, `house3d` services and the CLI. Hassfest and HACS treat a domain as an identity. |
| Effort | None | Small: about 35 files (the 17 + 3 listed above and prose), and no logic changes | Large: 76 + 77 files, and a deprecation period for the old names |
| Risk | Name suggests a standalone 3D tool rather than the Home Assistant layer of home-studio | Low | High |

Preserved in every option: the domain `house3d`, the card element `house-3d-card`, the static
path `/house3d_card`, the CLI `house3d`, the package `house3d_builder`, `house3d.toml` and the
dashboard YAML keys. A repository name that differs from the domain is normal for Home
Assistant; say so in the README.

## Compatibility aliases
1. **Sibling discovery on both sides.**
   - home-studio tests and docs resolve the integration with one helper that tries
     `HA_HOUSE3D_DIR`, then `../ha-home-studio`, then `../ha-home-studio`.
   - `studio.py` already finds home-studio by `house3d.toml`, `HOUSE3D_STUDIO`, then
     `../home-studio`. Keep that. It is unaffected, because home-studio is not renamed.
   - Make the "next to ..." labels derive from the real directory name.
2. **Checkout paths in workflows.** Use `${{ github.event.repository.name }}` instead of the
   literal `ha-house3d`.
3. **`$schema` rewrite.** `src/migrate/house3d.ts` accepts either directory name in its
   regex. Fix the `$id` owner.
4. **Redirect hygiene.** Never create a new repository called `ha-house3d` under the same
   owner, or the redirect is lost.

## Migration tests

- A sibling-discovery test on both sides: temp directories named `ha-house3d` and
  `ha-home-studio` each resolve; with both present, the environment variable wins; with
  neither present, the error names the options.
- A contract test that the identifiers are unchanged: the `manifest.json` domain, the
  `house-3d-card` element, the `/house3d_card` path and an example dashboard YAML.
- A manual check before the first release: add the repository to HACS in a test Home Assistant,
  rename it, then confirm the update appears and the card loads.

## Rollback
- Renaming back is one GitHub setting. The redirect then follows the original name again, as
  long as no other repository took it.
- Land the rename in separate commits (URLs and docs; discovery; workflows), so each can be
  reverted alone.
- Tag the last release made under the old name, so users can re-add the old URL.
- (b) involves no data migration, so nothing in Home Assistant needs undoing.
