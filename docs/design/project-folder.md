# Project folder format: `Name.hstudio/` (#398)

Status: reviewed (editor session, 2026-12-23, §11); steps 1, 2 and 6 built, 3–5 wait for the owner. Decision (owner, 2026-12-23): a project **folder** `Name.hstudio/` is the working format;
the `.hstudio` zip (N1 #304: src/io/archive.ts, src/io/project-deps.ts, src/cli/archive.ts) stays the transport and
export form. Loose single-file houses (`house.yaml` with sidecars beside it) keep working exactly as today.

## 1. Goals and non-goals

Goals
- One place for everything that belongs to a house: model, alternatives, assets, private records, measuring log and
  photos, recovery snapshots. Today these are sidecars derived by string surgery on the house path in five modules.
- Git-friendly and diffable: plain YAML/JSON and ordinary files, no binary container as the working copy; one
  `git init` in the folder versions the whole project.
- Agent-editable: CLI, MCP (`mcp <project folder>` already serves a folder) and the editor agent read and write
  ordinary files through the existing ops; nothing needs unzip/re-zip on every save.
- Private separation by place, not by naming convention: everything personal lives in `private/`, which no export,
  archive or commit touches unless asked.
- One resolver module so no caller derives a sidecar path again.

Non-goals
- No new house file format: `house.yaml` stays the commented YAML of docs/format.md, paths in it stay relative to it.
- No database, no binary project file, no lock-in: a project folder minus `project.yaml` is still a valid loose house.
- No macOS package (bundle) display. Declaring `Name.hstudio` a package needs a native app with an exported UTI;
  Finder would then hide the folder's contents, `showDirectoryPicker` and agents could not browse into it, and git
  tools would show it oddly. Optional later, only if a native wrapper appears (open question Q6).
- No multi-user sync or merge beyond what git and alternatives (#260/#388) already give.
- No credentials in the project, ever (HA tokens stay in the environment / HA settings, as `home-studio.toml`'s
  `token_env` already does in ha-home-studio).

Why a folder rather than a single file: a zip working copy is rewritten whole on every save (slow with GLBs, no
partial writes, no `git diff`, risky on crash), agents cannot `edit` inside it, and privacy would depend on filtering
every write. A folder gives atomic per-file writes (commitHouse already does temp+rename per file), per-file diffs
and a directory boundary for private data. The zip remains ideal for sending one file to someone.

## 2. Layout and `project.yaml`

```
Villa.hstudio/
  project.yaml      manifest (below)
  house.yaml        the shareable model, commented YAML, as today
  alts/             design alternatives (#260/#388): <name>.yaml (was <house>.alts/<name>.yaml)
  assets/           files the house names: models/ textures/ palettes/ references/ (plan images, underlays) views/
  private/          never exported, packed or committed unless asked (see §4)
    records.yaml      #263 object records, #268 hidden-run photos/receipts entries (was <house>.records.yaml)
    measure.yaml      #262 measuring log (was <house>.measure.yaml)
    measure/photos/   #390 photos <sha256>.<ext> (was <house>.measure/photos/)
    links.json        confirmed HA links for the home graph / drift (today only passed as --links FILE)
    capture/          raw capture files imported for #261 (scans, room-plan JSON)
    attachments/      #268 hidden-infrastructure photos and receipts
    tasks/            per-project owner notes/tasks and their screenshots (later, §5)
  history/          N3 #306 snapshots: index.json, <id>.json manifests, objects/<sha256> (house, alts, assets stored once); built: src/core/snapshots.ts, src/io/snapshots.ts, `snapshot` CLI
  .home-studio/     machine-local state, already a convention: proposals/ (D4 #236), caches
  out/              `build` output (default, as today: <house dir>/out)
  .gitignore        generated (§4)
```

Capture alternatives (`capture-<date>.yaml`, src/cli/capture.ts) are alternatives and go to `alts/` like any other;
their raw source files go to `private/capture/`.

`project.yaml` (version 1; unknown keys are kept and warned, never dropped):

```yaml
# Home Studio project. Paths are relative to this folder.
format: home-studio-project     # required, exact
version: 1                      # required integer; a reader refuses a version newer than it knows
id: 7f3c9a0e-...                # required, random UUID made once; stable across moves/renames (drafts, recent, device views)
name: Villa                     # display name (default: folder name without .hstudio)
house: house.yaml               # the main house file (default house.yaml)
# houses:                       # later (v1 readers ignore with a warning): variants / several buildings
#   - { id: main, file: house.yaml }
#   - { id: annex, file: annex/house.yaml }
units: metric                   # display preference only; house.yaml is always metres
settings: {}                    # editor/project settings that are not model data (grid, default view ...)
created: 2026-12-23T10:00:00Z
```

Rules
- The house file stays the source of truth for model data. There is no location/north in the manifest: house.yaml's
  site keys are the only truth (Q3 resolved). A `location` key in project.yaml is kept as an unknown key with a warning.
- Multiple houses/variants later: `houses:` replaces `house:`; each entry gets its own `alts/<id>/`,
  `private/<id>/` subtree only if needed. v1 does not create it; the resolver API already takes an optional house id.
- A file is a project when it is a directory containing `project.yaml` with `format: home-studio-project`. The
  `.hstudio` suffix is a convention, not required (a git checkout called `villa/` with a project.yaml is a project).

## 3. The resolver: `src/io/project.ts`

One module, pure path logic plus small fs reads, used by every caller instead of `replace(/\.ya?ml$/,'')+...`.

```ts
export type ProjectKind = 'folder' | 'loose';
export interface ProjectPaths {
  records: string; alts: string; measure: string; photos: string; links: string;
  capture: string; attachments: string; assets: string; history: string; private: string;
  proposals: string; out: string; tasks: string | null;
}
export interface Project {
  kind: ProjectKind; root: string; housePath: string; manifest: ProjectManifest | null; paths: ProjectPaths;
}
export function openProject(pathOrFolder: string, opts?: { house?: string }): Project;   // sync, throws ProjectError
export function isProjectFolder(dir: string): boolean;
export function parseManifest(text: string): { manifest: ProjectManifest; warnings: string[] };   // pure
export function manifestText(m: ProjectManifest): string;                                       // commented YAML
export function privatePrefixes(p: Project): string[];   // relative paths an export/archive must leave out
export function newProject(dir: string, opts): Project;  // writes project.yaml, house.yaml, .gitignore (atomic)
```

`openProject(x)`:
1. `x` is a directory with project.yaml → `kind: 'folder'`, root = x, housePath = root/manifest.house.
2. `x` is a file inside a project folder (walk up at most to the first dir with project.yaml, stopping at the first
   `.git`/filesystem root, max 3 levels) → folder project, `housePath = x` (lets `inspect Villa.hstudio/house.yaml` and
   ha-home-studio's `house = ".../house.yaml"` get folder paths automatically).
3. Otherwise `x` is a loose house file (or a folder with house.yaml but no project.yaml, as the dev server and
   `pack` accept today) → `kind: 'loose'`, root = dirname, and **paths exactly as today**:

| path | folder project | loose `<stem>` = house path minus `.yaml` (unchanged) |
|---|---|---|
| records | private/records.yaml | `<stem>.records.yaml` |
| alts | alts/ | `<stem>.alts/` |
| measure | private/measure.yaml | `<stem>.measure.yaml` |
| photos | private/measure/photos/ | `<stem>.measure/photos/` |
| links | private/links.json | `<stem>.links.json` (new default; `--links` still wins) |
| capture | private/capture/ | `<stem>.capture/` (new) |
| attachments | private/attachments/ | `<stem>.attachments/` (new, #268) |
| assets | assets/ | root (models/, textures/, palettes/ ... beside the house) |
| history | history/ | `<stem>.history/` (new, N3) |
| private | private/ | none: the list of private sidecars above |
| proposals | .home-studio/proposals | `<dir>/.home-studio/proposals` (unchanged) |
| out | out/ | `<dir>/out` (unchanged) |
| tasks | private/tasks/ | null |

The existing exports stay as thin wrappers so in-flight branches keep compiling: `records.sidecarPath(house)`,
`measure.sidecarPath(house)`, `alternatives.altDir(house)`, `measure-photos.privateDir/photosDir` (#390 branch),
`palette.housePalettesDir(house)`, `proposal-store.proposalDir(house)` become `openProject(house).paths.X`. Core
modules (src/core) must stay fs-free where they are pure today: the wrappers move the fs probe into io; core keeps a
`stemPath` helper for loose names only. The browser gets a variant `projectFromManifest(text, list)` with no fs.

### Every place that derives or reads project files today

| where | what | change |
|---|---|---|
| src/core/records.ts:30 `sidecarPath` | `<house>.records.yaml` | wrapper → paths.records |
| src/cli/records.ts:24 | uses sidecarPath(resolve(house)) | openProject |
| src/core/alternatives.ts:21 `altDir` | `<house>.alts` | wrapper → paths.alts |
| src/cli/alt.ts:32,41,52,65,90 | altPath/saveAlt/list; `loadHouse(..., {dir: dirname(house)})` 57,86,100 | openProject; dir stays dirname(housePath) |
| src/cli/capture.ts:24,30,31,108 | capture alternatives in `<house>.alts/` | paths.alts; raw files → paths.capture |
| src/core/capture-suggest.ts, src/io/capture-import.ts | pure; file names recorded in `source[].file` | record paths relative to root |
| src/core/measure.ts:35,60,66 `sidecarPath`, loadSession, appendEntries | `<house>.measure.yaml` | paths.measure |
| src/cli/measure.ts:54,78 | prints sidecarPath | paths.measure |
| 390 branch src/core/measure-photos.ts:12-13 | `<house>.measure/photos` | paths.photos |
| 268 branch records.ts photos/receipts fields | file names in records | stored under paths.attachments |
| src/cli/graph-query.ts:30, src/cli/drift.ts:38, src/cli/query.ts:98, src/cli/mcp/job.ts:158 | confirmed links only via `--links FILE` | default paths.links when present |
| src/core/home-graph.ts, src/core/drift.ts | pure, links passed in | none |
| src/cli/proposal-store.ts:18 `proposalDir` | `<dir>/.home-studio/proposals` | paths.proposals (same place for both kinds) |
| src/cli/mcp/paths.ts:45-56 | checkProposalDir via proposalDir | unchanged API |
| src/cli/palette.ts:11 `housePalettesDir` | `<dir>/palettes` | paths.assets + /palettes |
| src/app/palettes-api.ts:65,99,110 | `<houseDir>/palettes` (server) | server passes resolver's palettes dir |
| src/app/underlay-files.ts:19,37 | new images at `references/` | `assets/references/` when the source is a folder project |
| src/io/project-deps.ts:6 `PROJECT_DIRS` | palettes, references, views, textures, models at root | folder: `assets/` + these; loose: as today |
| src/app/project-files-api.ts | lists PROJECT_DIRS under houseDir | uses resolver; never lists private/, history/ |
| src/app/files.ts `openFolder` 70-87, `dirList` 116 | house.yaml else first .yaml; lists PROJECT_DIRS | read project.yaml first (§5) |
| src/cli/archive.ts:14-22 walk, 43-48 pack, 60-75 unpack | whole folder minus dot-dirs/credentials | §7; **today it packs `<house>.records.yaml`, `.measure.yaml` and `.alts/` of a loose house** (390 branch only skips `*.measure/`) — fixed in step 1 |
| src/io/archive.ts manifest | `hstudio.json` v1 | §7 |
| src/io/asset-inventory.ts planRelink/applyRelink | relink by prefix | used by migrate |
| src/cli/assets.ts:51 | walks dirname(file) for unreferenced files | folder: walk assets/ only, never private/ |
| src/io/publish-flow.ts / src/cli/publish.ts:38-55 makeDraft | copies every referencedFiles path into draft `assets/` | refuse private/ and history/ paths (§4) |
| src/cli/main.ts:158 build out, `fileReader(dirname)` | `<dir>/out` | paths.out; reader unchanged |
| src/cli/commit.ts:9 | lock `<house>.home-studio.lock` | unchanged (beside the house file; gitignored) |
| src/cli/revision-store.ts | cache keyed by absolute house path, outside the project | unchanged; migrate moves the house so `inspect --since` starts fresh (documented) |
| src/cli/inspect.ts:146 saveSnapshot | as above | none |
| src/cli/preview.ts:36 `.marks.json` | beside the output PNG, not the house | none |
| all `loadHouse(text, {dir: dirname(file)})` (alt, entities, foundation, troubleshoot, drawing, health, edit, drift, query, preview, coverage, ha-sync, suggest-walls, sun, commission, runoff, cutfill, investigate, inspect, main) | asset base dir = house dir | unchanged; only the **argument** may now be a folder (step 2) |
| src/cli/mcp/server.ts, paths.ts housePath | root folder, default `house.yaml` | default = manifest.house |
| src/app/server.ts:28 hasHouse, 101 houseRaw, 63 houseFile | folder with house.yaml; serves any file under it | resolver for the house name; **refuse private/, history/, .home-studio/** in `/examples/*` |
| src/viewer/view-store.ts:10 `deviceKey(project)` | localStorage key per project string (caller-chosen) | use manifest `id` when there is one |
| src/app/files.ts autosave/DraftQueue | IndexedDB drafts keyed by random id, name + label | add projectId + house path (§5) |
| src/agent/sessions.ts:158 | temp `house/house.yaml` + `.home-studio/proposals` | unchanged (loose shape in a temp folder) |
| src/tasks/repo.ts, src/cli/task.ts, src/tasks/store.ts:297 | repo `tasks/`, `tasks/files/` (gitignored) | unchanged for dev tasks (§5) |
| ha-home-studio builder/home_studio_ha/config.py, `__main__.py` | `home-studio.toml house = "house.yaml"`, out beside it | works unchanged with `Villa.hstudio/house.yaml` (§8) |

## 4. Privacy rules

- `private/` and `history/` are never read by `build`, the twin, GLB, viewer bundle, preview, `publish` draft,
  the dev server's file routes or `/api/project-files`. Enforced in one function, `isPrivatePath(project, rel)`, built
  from `privatePrefixes()`; for loose houses it covers the private sidecars listed in §3.
- A house file reference into `private/` or `history/` (e.g. a model path) is a `check`/`health` problem and is
  skipped by `publish` and `pack` with a warning; `referencedFiles` marks it `safe: false`.
- Records leave only through `records.exportFilter()` (as today).
- Alternatives are shareable: a loose house's `<house>.alts/` stays packed (as today), a folder's `alts/` is packed.
  `pack` prints what it left out (records, measure log, photos, links, annotations, history).
- `isPrivatePath(project, path)` checks the real path: it resolves symlinks (a link inside the folder must not lead
  out of it or into private/) and compares case-insensitively (macOS). A path outside the root counts as private.
- Archives: `pack` leaves out `private/` (and loose private sidecars) unless `--private`, and `history/` unless
  `--history`. `.home-studio/`, `out/`, locks and `*.tmp` are never packed. The editor's Export archive never packs
  private data (no option in the UI in v1).
- Git: `project new`/`migrate` write `Villa.hstudio/.gitignore` (left alone when it exists; `project info` warns when it
  no longer lists `private/`):
  ```
  # Home Studio: personal and machine-local files stay on this computer
  private/
  history/
  .home-studio/
  out/
  *.home-studio.lock
  *.tmp
  ```
- Credentials are never stored in the project. `project.yaml` has no token field; `isCredentialPath` files are refused
  by `project migrate`/`new` copying, by archives (as today) and `project info` warns if one exists in the folder.
- MCP: `mcp <folder>` may read `private/links.json` (local agent, as `--links` today); it never serves private
  files to a remote. The editor chat agent gets only the draft text (unchanged).

## 5. Editor and server

Open
- **Open folder** (Chrome/Edge, `showDirectoryPicker`): if project.yaml exists, parse it with the pure
  `parseManifest`, open `manifest.house`; Source gets `project: {id, name, root: dirHandle, houseRel}`; the title bar
  shows `name`. Otherwise today's behaviour (house.yaml, else the first .yaml) = loose.
- The user may pick the `Villa.hstudio` folder or its parent's house file: opening `house.yaml` alone by file picker
  gives a loose source with no folder access (as today); the toast suggests "Open folder" for assets.
- Safari/Firefox (no directory picker): **Open archive** (exists) and, new, a read-only folder import through
  `<input type=file webkitdirectory>` that builds an in-memory Source like `archiveSource` (private/ skipped while
  reading: `webkitdirectory` lists private files too; they are skipped unread and the dialog text says so). Saving there downloads `house.yaml` or exports an archive; it never claims to write the folder.

Save
- Save writes `house.yaml` through the file handle as today (with DiskConflict). Nothing else is written by Save.
- Sidecars the editor writes later (records, alternatives, history) go through `source.writeFile` with paths from the
  browser resolver, so they land in the right place for both kinds.
- Save As:
  - "Save house file as…" (today's `showSaveFilePicker`): writes a loose YAML copy. From a folder project it warns
    that `assets/...` references only resolve if the copy sits in a project folder; recommend Export archive instead.
    Save As works as #377 does it: the Source keeps `Source.dir`, src/app/underlay-save.ts copies the plan images
    the house names, and `writeFile` is cleared when the new place is unknown (so nothing is written to the old
    folder under the new name).
  - "Save as project…" (new; Chrome): pick a parent directory, create `<Name>.hstudio/`, write project.yaml,
    house.yaml (relinked), .gitignore, and copy every referenced file readable through the current Source into
    `assets/`. Private sidecars are not copied by the browser (it cannot see them); the dialog says to use
    `home-studio project migrate` for a house with records, measurements or alternatives.
- Drafts/autosave: stay in IndexedDB (fast, works without permission, Safari too). Each draft gains `projectId?`
  and `house?` (relative path) so "Unsaved drafts" can show the project name and, on reopening that project, offer
  its draft first. The project id only finds candidate drafts: the editor offers a draft first only when its base
  text also matches the opened house.yaml (editor session). Drafts are never written into the project folder by autosave; N3 checkpoints (#306) are written
  to `history/` only on explicit events (before import, agent apply, publish, and the editor's Save, #424: `before-save`; #896: `saved` at each Save by hand, and at most one per 10 minutes when it saves automatically) when the folder is writable.
- Recent files (new): IndexedDB store `recent` of `{projectId?, name, kind, handle}` (directory or file handles are
  structured-cloneable in Chromium), max 10; reopening calls `requestPermission`. Safari: no recent list.
- Dev server: `houseFolders`/`hasHouse` accept a folder with project.yaml (house = manifest.house); `houseRaw` and
  palettes use the resolver; `/examples/<name>/<file>` refuses private paths (`isPrivatePath`), dot paths,
  credential files and links leaving the folder (editor session, in server.ts); the list endpoint
  shows the manifest name. The server stays read-only for houses (no save route in this design).
- tasks/: recommendation — **repo dev tasks stay where they are** (`tasks/` of the home-studio checkout,
  `HOME_STUDIO_TASKS`, screenshots in gitignored `tasks/files/`); they are about the program. Owner notes about one
  house (task marks pinned to elements, screenshots of the real house) belong to that project: later in
  `private/tasks/` with the same store format (src/tasks/store.ts takes a dir already), when the task panel becomes a
  user feature. Not part of v1 (Q5).

## 6. Migration and project commands (`src/cli/project.ts`)

```
home-studio project new <Name|dir> [--house house.yaml] [--from house.yaml]   create Name.hstudio/
home-studio project info <path> [--json]                                         kind, root, house, paths, private files, warnings
home-studio project migrate <house.yaml> [--to Name.hstudio] [--dry-run] [--copy]
home-studio project unmigrate <Name.hstudio> [--to dir] [--dry-run]               the reverse (loose layout)
```

`migrate` plan (pure planner `planMigration(loose, target, listing)` → list of moves + relink plan; the CLI applies):
1. Refuse if the target exists and is not empty, if any source is a symlink, or if the house fails to parse.
2. `house.yaml` ← the house file (renamed to `house.yaml`; the original name recorded in project.yaml as a comment).
3. Sidecars: `<stem>.records.yaml` → private/records.yaml, `<stem>.measure.yaml` → private/measure.yaml,
   `<stem>.measure/` → private/measure/, `<stem>.alts/*` → alts/, `.home-studio/proposals/*` whose `house` field is
   this file → .home-studio/proposals/ (rewriting `house: house.yaml`), `<stem>.links.json` → private/links.json.
4. Assets: every safe referenced file and every file of PROJECT_DIRS → `assets/<same path>`; references rewritten
   with `planRelink`/`applyRelink` (comments kept) from `models/x.glb` to `assets/models/x.glb`. Unsafe or missing
   references are listed and left unchanged. Library (`lib:`) references are untouched.
5. Alternatives store full base text: their `base.text` and snapshot `text` get the same relink so adopt still merges
   cleanly; the base revision is recomputed and recorded (`migrated_from` revision kept for traceability).
6. Write project.yaml (new id), .gitignore, then the house last.
- Default is **copy** into the new folder and leave the loose files in place (safest, reversible by deleting the
  folder). `--move` removes the originals after a verify pass (every file hashed equal at the destination, the new
  house loads and `inspect` gives the same element count). A `migrate.json` log in `.home-studio/` records each move
  so `unmigrate` can restore names exactly.
- The GeoJSON of `site.context` (the neighbouring buildings, #740) is copied too, at the same path beside `house.yaml` (not under `assets/`) and listed in the output; `pack` still leaves it out unless `--location`. `project info` and `check` warn when the file is missing; `unmigrate` and the editor's Save as project bring it along. `--move` leaves it in place (other houses may share it).
- `--dry-run` prints the full plan (moves, relinks, skipped, private files found) and writes nothing.
- `unmigrate` reverses: house → `<dir>/<name>.yaml`, private/* → loose sidecars, assets relinked back.
- `project new --from house.yaml` = migrate with copy; `project new Name` writes an empty house from the existing
  new-house template.

## 7. Archive

- `.hstudio` zip = the project folder minus `private/`, `history/`, `.home-studio/`, `out/`, locks, credentials;
  `--private` / `--history` include those (manifest says so, unpack warns).
- `hstudio.json` stays `version: 1` and gains optional keys old readers ignore (unpackArchive only checks
  `format`, integer `version >= 1`, `house`, `files`):
  `{"format":"hstudio","version":1,"house":"house.yaml","project":"project.yaml","private":false,"history":false,"files":[...]}`.
  `left_out` (#819) names the kinds of thing left out on purpose (`position`, `neighbours`, `maps`, `links`, `private`,
  `history`, `notes`, `comments`, `pictures`, `other`), never which or where; an archive without it says nothing.
  A v1 reader opening a new archive still gets house.yaml with its `assets/...` paths, which resolve inside the zip.
- Loose house packed as today: no `project` key; unpack recreates the loose layout. `unpack --project` turns any
  archive into `Name.hstudio/` (writing project.yaml when missing).
- Name clash: an archive `Villa.hstudio` and a folder `Villa.hstudio/` cannot share a directory. `pack Villa.hstudio/`
  defaults to `Villa-<yyyy-mm-dd>.hstudio` beside it; `unpack x.hstudio` defaults to `<manifest name>.hstudio/` and
  refuses (with `--out` hint) if that path is the archive itself or exists. Kinds are told apart by `stat`, never by
  name (Q1).
- Editor Export archive: from a folder source it lists via `dirList` over the whole folder with the same exclusions
  (not just PROJECT_DIRS); Open archive of a project archive gives a Source with `project` set but no handle.

## 8. Home Assistant and publish

- The HA integration (`ha-home-studio/custom_components/home_studio`) only ever receives `house.glb`, `twin.json`,
  `building.json` (and `register.json`) by upload; it never sees house.yaml or the project. **No change.**
- The card (vendored viewer) loads those files from `/home_studio_house/`; device-scope views use
  `deviceKey(project)` — #387's per-house camera memory is keyed by the project id when there is one (editor side); the published twin may carry the manifest `id` (non-personal UUID) as `project` so device
  views survive renames; optional, behind the viewer contract (docs/viewer-contract.md).
- ha-home-studio's `home-studio-ha` (`home-studio.toml house = ...`, `publish [house.yaml|DIR]`, out beside the house)
  works unchanged with `house = "Villa.hstudio/house.yaml"`; accepting a project folder there is an ha-home-studio change
  for its owner, not this repo (it can call `home-studio project info --json`).
- `publish` (src/cli/publish.ts makeDraft): takes a folder or house; draft `assets/` strips one leading `assets/` from
  a folder project's references (Q4 decided: `assets/models/x.glb` lands at draft `assets/models/x.glb`); skips private/history references (§4); records never enter (already true).

## 9. Implementation plan

Owners: **core/CLI** = this session (claude-projfmt); **app** = the editor session (src/app/*). Each step lands
alone with `bun run checkpoint`, tests named.

1. **Resolver + loose parity** (core/CLI). `src/io/project.ts` (openProject, parseManifest, manifestText,
   privatePrefixes, isPrivatePath, stemPath). Wrap `records.sidecarPath`, `measure.sidecarPath`, `altDir`,
   `housePalettesDir`, `proposalDir` around it; switch cli/records, measure, alt, capture, palette, proposal-store.
   Fix `pack` to leave out loose private sidecars. Tests: test/project.test.ts (loose paths byte-identical to today
   for `a.yaml`, `a.yml`, `dir/house.yaml`; folder paths; manifest parse/version refusal/unknown keys; walk-up from
   a file); archive.test.ts (loose records/measure/alts not packed unless --private). Existing records, measure,
   alternatives, capture, palette tests pass unchanged.
2. **Folder arguments** (core/CLI). `houseArg()` + main.ts pre-pass mapping a project-folder positional to its house
   for house commands (pack, unpack, mcp, project opt out); mcp default house = manifest.house; build `out` from
   resolver; links default for graph/drift/query. Tests: cli runs on a fixture `test/fixtures/project/Demo.hstudio/`
   (inspect, check, build, records, measure, alt list, mcp housePath).
3. **`project new|info`** (core/CLI) + generated .gitignore. Tests: new → loads; info JSON; .gitignore content;
   credential warning.
4. **`project migrate|unmigrate`** (core/CLI), pure planner + apply, copy default, `--move` verify, `--dry-run`.
   Tests: round trip loose → folder → loose byte-equal for every file; relink keeps comments; alternatives still
   adopt after migrate; refusal on symlink/non-empty target; dry-run writes nothing.
5. **Archive v1+ keys** (core/CLI + io). pack/unpack for folders, exclusions, `--private/--history/--project`, name
   clash defaults. Tests: archive.test.ts (old reader accepts new manifest, new reader accepts old; private excluded;
   unpack refuses self-clash).
6. **Privacy guards in exports** (core/CLI). referencedFiles marks private/history unsafe; publish makeDraft and
   assets walk skip them; health/check problem. Tests: publish draft and GLB never contain a private file;
   health reports the reference.
7. **Dev server** (app — editor session or this session by agreement; server.ts is shared): `hasHouse`/
   `houseFolders`/`houseRaw` via resolver, `/examples/*` refuses private/history/dot paths, project-files-api lists
   `assets/` for folders. Tests: test/app-server.test.ts (folder project listed; private file 404).
8. **Editor** (app, editor session) — files and changes:
   - `src/app/files.ts`: `Source.project?: {id, name, houseRel}`; `openFolder` reads project.yaml via
     `parseManifest`; `dirList` for folder projects walks the whole folder minus private/history/dot/out;
     `buildArchive` adds `project.yaml` and the new manifest keys; `archiveSource` sets `project`; `save` As clears
     `readFile/writeFile/list` when the target is not the same file; new `saveAsProject(source, text, parent)`;
     new `openFolderReadOnly()` (webkitdirectory) for Safari; `Autosave` gains `projectId?`, `house?`; new `recent`
     IndexedDB store (bump DB version to 2 with an upgrade that keeps `autosave`).
   - `src/app/editor.ts`: carry `source.project` through `load`/`save` (line 156 keeps `project` on Save As only
     for Save as project); title from manifest name; DraftQueue.update passes projectId.
   - `src/app/main.ts`: File menu items "Save as project…", "Open recent" (Chrome), folder-import fallback when
     `!canPickDir`; export filename from manifest name with date (line 1039); draft menu shows project name;
     restore prefers the open project's draft.
   - `src/app/underlay-files.ts`: `underlayName` prefix `assets/references/` for folder projects.
   - `src/app/palettes-api.ts` / `src/app/server.ts`: palettes dir from resolver (step 7).
   - `src/app/index.html`: menu entries. Browser tests: a folder-project open/save/export suite in test/browser
     (registered in tools/browser-suites.ts), plus unit tests for files.ts helpers (fake handles as in existing tests).
9. **Later**: N3 history/ writer (#306), private/tasks, `houses:` variants, twin `project` id for device views.

Steps 1–6 need no src/app change; step 1 must land before #390/#268 add more `<stem>.X` derivations (ask those
sessions to call the resolver wrappers instead).

## 10. Open questions

- Q1. Same `.hstudio` extension for the zip and the folder (decided), with date-suffixed pack defaults — or a
  distinct archive name like `Villa.hstudio.zip`? Recommendation: keep `.hstudio` for both, tell apart by stat.
- Q2. `assets/` subfolder (rewrites references on migrate) vs keeping models/, textures/ ... at the project root
  (no rewrite, root less tidy). This design follows the owner's layout: `assets/`.
- Q3. Resolved: no location/north in project.yaml; house.yaml's site keys are the only truth.
- Q4. Decided: publish drafts strip the leading `assets/` of a folder project's references.
- Q5. Should the owner's house tasks (now in the repo's tasks/, some with real-house screenshots) move to the
  project's `private/tasks/` once the task panel is a user feature?
- Q6. macOS package display: confirm it stays off unless a native wrapper exists.
- Q7. Decided: proposals stay in `.home-studio/proposals` (machine-local, never packed).
- Q8. Should `migrate` default to `--move` once trusted? Recommendation: copy stays the default.

## 11. Review (editor session, 2026-12-23)

1. Alternatives are shareable: loose `<house>.alts/` stays packed, a folder's `alts/` is packed; `pack` prints what it
   left out (records, measure log, photos, links, history). (§4)
2. No location/north in project.yaml (Q3). (§2)
3. Drafts: the project id only finds candidates; a draft is offered first only when its base text matches the opened
   house.yaml (editor session). (§5)
4. `isPrivatePath` checks the realpath and compares case-insensitively. (§4)
5. Save As as #377 does it (Source.dir + src/app/underlay-save.ts; writeFile cleared when the new place is unknown). (§5)
6. #387's per-house camera memory is keyed by the project id when there is one (editor side). (§8)
7. `/examples/*` guard: the editor session adds it in server.ts with `isPrivatePath` (private, dot paths, credential
   files, links leaving the folder). (§5)
8. `webkitdirectory` lists private files too: skipped unread, the dialog says so (editor side). (§5)
9. Q4: publish drafts strip the leading `assets/`. Q7: proposals stay in `.home-studio/proposals`.

Owner direction (2026-12-23): the project is unreleased, breaking changes are fine; tests stay light.
