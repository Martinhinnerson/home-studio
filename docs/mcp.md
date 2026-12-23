# MCP server

`home-studio mcp <project folder>` lets an agent work on the house files in one folder through the
[Model Context Protocol](https://modelcontextprotocol.io). It is optional: nothing starts it unless you add it to your
agent, and the CLI in the [agent guide](agent-guide.md) does the same things. It talks over stdin and stdout only, with
no network listener, and runs on your computer.

## Set it up

Replace `/path/to/home-studio` with this repository and `/path/to/project` with the folder holding `house.yaml`.
Use full paths. Both commands below are read-only, which means no house file is ever changed (the agent can still
[propose](#proposals) changes); add `--write` after the folder to let the agent save changes.

Claude Code (kept for you, in the folder where you run it):

```sh
claude mcp add home-studio -- bun /path/to/home-studio/src/cli/main.ts mcp /path/to/project
claude mcp list      # home-studio ... Connected
claude mcp remove home-studio
```

Codex:

```sh
codex mcp add home-studio -- bun /path/to/home-studio/src/cli/main.ts mcp /path/to/project
codex mcp remove home-studio
```

which writes this to `~/.codex/config.toml`:

```toml
[mcp_servers.home-studio]
command = "bun"
args = ["/path/to/home-studio/src/cli/main.ts", "mcp", "/path/to/project"]
```

## Tools

| Tool | What it does | Same as |
| --- | --- | --- |
| `inspect` | Summary and revision, element rows, `since` a revision | `inspect` |
| `query` | `contents`, `near`, `clearance`, `violations`, `ground`, `spans`, `adjacent`, `place`, `footprint` | `query` |
| `health` | Load warnings, geometry, clearance, assets, terrain; with `snapshot` files also Home Assistant bindings; `since` lists new issues | `health` |
| `preview` | Floor or site plan as a PNG image, or the floor in 3D with `view: "iso"` (needs Chrome); `marks: true` numbers the objects | `preview` |
| `dry_run` | Edit operations or a semantic command, not written; `preview: true` adds before/after | `edit`, `do` |
| `proposal` | Edits staged for the owner to review, see [Proposals](#proposals) | `propose` |
| `recipe` | [Modelling recipes](#recipes): list, show, dry run, propose, apply | `recipe` |
| `knowledge` | [Questions about the house and Home Assistant](#house-knowledge), from snapshot files | `query graph find` |
| `apply` | The same, written. Only with `--write`, and only with the current revision in `expect` | `edit --write`, `do --write` |

Every tool takes `house`, a file in the project folder (default `house.yaml`). The edit operations are not listed in
the tool descriptions, to keep them short: `dry_run {"help": "ops"}` lists them, `{"help": "opening.add"}` shows one
with an example and `{"help": "do"}` explains the semantic commands.

```json
{"name": "inspect", "arguments": {}}
{"name": "dry_run", "arguments": {"do": {"command": "against", "target": "sofa", "options": {"facing": "tv"}}, "preview": true}}
{"name": "apply", "arguments": {"ops": [{"op": "move", "id": "sofa", "at": [2, 1]}], "expect": "<revision from inspect>"}}
```

Results and errors are the CLI's. A failed call has `isError` and `{"version":1,"error":{code,message,…}}`: codes such
as `invalid_input`, `stale_revision` (with the current `revision`), `not_found`, `ambiguous` (with `candidates`),
`impossible`, and here also `path_refused`. One call returns at most 16 000 characters of text. A longer result says
how much there is and which `offset` continues it; after `apply`, use `inspect` with `since` instead, so nothing is
written twice.

A client can cancel a call: a reading call's process is stopped and no answer is sent, and at most four run at once. A 3D preview's process is asked to stop first, so that it closes its Chrome (it is killed after a minute if it does not); closing the server does the same.
A call that writes any file (`apply`, `recipe` `propose` and `apply`, and every `proposal` action but `list`, `show` and a plain `check`) is left to finish once started, so that it cannot leave a lock file or a half-done state behind.

## Previews and health

`preview` draws the plan unless `view` is `"iso"`, the same image as `preview <house> --fast` (720 px wide); `pixels`
sets another size. It starts headless Chrome on your computer, which only reaches the preview's own local page and the
models in the house's folder, and gives up after two minutes. `floor`, `focus` (an item, stair or wall, not a room) and
`marks` work in both views; `layers` and `bounds` are for the plan. Without Chrome the call fails with `render_failed`.

```json
{"name": "preview", "arguments": {"view": "iso", "floor": "upstairs", "marks": true}}
{"name": "health", "arguments": {"snapshot": ["ha.json"]}}
```

`health` takes up to 4 `snapshot` files, `.json` inside the project folder, as `knowledge` does (CLI:
`health house.yaml --snapshot ha.json`).

The [editor chat](agent-chat.md) runs this server read-only and may use both, the 3D view included: it sees the
conversation's copy of the draft and can change nothing with it. That copy is only
`house.yaml`, so for a house with model files of its own the chat's 3D preview fails with "Missing models" (the plan
works), and its `health` calls those files missing.

## Proposals

`proposal` is [`home-studio propose`](agent-guide.md) with one `action`, the same JSON results and the same error codes.

| `action` | Arguments | Without `--write` |
| --- | --- | --- |
| `create` | `expect` (revision), `proposal` (`{title, reason, by?, groups: [{id, title?, requires?, ops}]}`, or `ops`) | yes |
| `list` | `all` for decided ones too | yes |
| `show` | `id`, `groups` (`"a,b"`), `ops`, `preview` for a before/after plan image, `floor` | yes |
| `check` | `id`, `rebase` | yes |
| `accept` | `id`, `expect` (required here), `groups`, `drop_refs` | no |
| `reject` | `id`, `note` | no |
| `undo` | `id` | no |

```json
{"name": "proposal", "arguments": {"action": "create", "expect": "<revision>", "proposal": {"title": "Move the sofa", "reason": "Clear the door", "ops": [{"op": "move", "id": "sofa", "at": [2, 1]}]}}}
{"name": "proposal", "arguments": {"action": "show", "id": "move-the-sofa", "preview": true}}
{"name": "proposal", "arguments": {"action": "accept", "id": "move-the-sofa", "expect": "<revision>"}}
```

`create` and `check` with `rebase` are allowed without `--write` on purpose: they write only
`.home-studio/proposals/` beside the house, never a house file, so a read-only agent can hand its changes to the owner,
who reviews and accepts them with `propose` or a `--write` server. Because it stores files, the tool is not marked
`readOnlyHint` in either mode; with `--write` it is marked destructive.

Accepting names the Home Assistant bindings it drops: without `drop_refs: true` it fails with `drop_refs_required` and
lists them in `lost`. A `check` that finds groups that no longer apply is a normal result with `ok: false` (the CLI also
sets its exit status). The proposals folder is refused (`path_refused`) if `.home-studio` or `proposals` leads outside
the project, or if anything in `proposals` is a symlink. The CLI's `--snapshot` and `--view 3d` are not offered here.

## Recipes

`recipe` is `home-studio recipe` with one `action`; the recipes and their parameters come from the program's registry,
so `list` and `show` are how to find them.

| `action` | Arguments | Without `--write` |
| --- | --- | --- |
| `list` | | yes |
| `show` | `name` | yes |
| `dry_run` | `name`, `params`, optionally `expect` | yes |
| `propose` | `name`, `params`, `expect`: stored as a [proposal](#proposals), the house is not changed (CLI: `recipe run … --propose`) | yes |
| `apply` | `name`, `params`, `expect` (required) | no |

```json
{"name": "recipe", "arguments": {"action": "propose", "name": "kitchen-run", "params": {"wall": "south"}, "expect": "<revision>"}}
```

## House knowledge

`knowledge` asks the model joined to Home Assistant **snapshot files** that are inside the project folder. It never
connects to Home Assistant and writes nothing. CLI: `query house.yaml graph find <ask> [--snapshot f.json]… --json`.

| `ask` | One row per |
| --- | --- |
| `windows` | window: is a contact sensor bound to it |
| `batteries` | modelled device or bound thing: does it run on a battery; also battery devices in a room's area that nothing binds |
| `links` | relationship (`rel`: `contains`, `binds`, `room_area`, `in_area`, `of_device`, `by_integration`, `used_by`) |

Arguments: `snapshot` (up to 4 `.json` files), `links` (confirmed links), `floor`, `room`, `rel`, `answer`, `fresh`
(`fresh` or `stale`), `fields`, `limit` (20, at most 100) and `cursor` (the `next` of the page before). A snapshot
older than 5 minutes is stale.

`answer` is `present`, `absent` or `unknown`. `absent` is only said when every snapshot given is connected, fresh and
complete; anything not read is `unknown`. For batteries, `absent` means Home Assistant reports no battery entity for
the device, which is not proof that it has none. Rows carry `evidence`: the relationships behind the answer, each with
who says so (`model`, `ha`, `confirmed` or `inferred`). Entity states are not returned.

```json
{"name": "knowledge", "arguments": {"ask": "batteries", "floor": "upstairs", "answer": "present", "snapshot": ["ha.json"]}}
```

The answers go to your agent and so to whatever model provider it uses, including names of rooms, devices and
entities. A snapshot file also holds states, and the other tools' folder rules let an agent with file access read it:
put one in the project folder only if that is all right.

## Limits

- Only `.yaml`/`.yml` house files inside the given folder. `..`, outside paths and symlinks that lead out are refused,
  and `apply`, `accept` and `undo` do not write through a symlink. Any such file in the folder can be read, so give it the project folder,
  not your home folder.
- `knowledge` and `health` also open `.json` snapshot and links files (16 MiB at most) inside the folder, with the same refusals.
- This limits what the tools will open. It is not a sandbox: your agent may have other ways to read files, and it does
  not guard against another program swapping links while a call runs.
- No Home Assistant control, no publishing and no live connection. No elevation preview, no `build` and no other
  `query graph` commands; use the CLI for those.
- Like the CLI, `inspect` and edits remember revision summaries in `$HOME_STUDIO_CACHE` or the temporary folder.
- Each call starts a Bun process, about 0.4 s on a current Mac.

## Protocol

Hand-written JSON-RPC 2.0, one message per line, without an SDK: the server needs only the lifecycle, `ping`,
`tools/list`, `tools/call` and cancellation. It implements the MCP revisions **2025-11-25** and **2025-06-18**. In
`initialize` it answers with the client's version if it is one of those, else with 2025-11-25, and the client decides
whether to go on. The newer 2026-07-28 revision drops `initialize`; it is not implemented. Its `server/discover` probe
gets "method not found", which tells a client that supports both to fall back. A client that only speaks 2026-07-28
cannot use this server.
