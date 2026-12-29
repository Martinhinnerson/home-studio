# Chat in the editor

A docked chat that asks a local agent about the draft you are editing (#273–#275). The contract is
`src/agent/protocol.ts`; the server (#274) and the dock (#273) are built, the review is being built against them.

- **Server** (`src/agent/`, `src/app/agent-api.ts`, development server only). Each conversation gets a temporary folder
  holding a copy of the draft as `house.yaml`. The provider runs there with `home-studio mcp <folder>`, without `--write`.
  Proposals the agent creates are read back from the folder and sent to the page. Real house files are never touched.
  That copy is the whole house file, so hidden runs (`hidden:`) and any `note:` on them can be read there like the rest of it; the private records file is not copied.
- **Claude Code provider**: the installed `claude` command, headless (`-p --output-format stream-json`), with
  `--mcp-config` + `--strict-mcp-config` for this server only, `--tools ""` (no shell, files or web),
  `--allowedTools mcp__home-studio`, `--setting-sources ""`, its own `--system-prompt`, and `--resume` to continue. It uses
  the login Claude Code already has. A **Codex provider** (below, "Codex") uses the installed `codex` with its own
  login folder for Home Studio and the same single MCP server, limited by flags and checked before it is offered. An
  **Anthropic API provider** (below, "Anthropic API") calls the Messages API with an API key set on the server, with the same
  single MCP server. A **fake** provider with scripted answers serves tests.
- **Page**: the dock (`src/app/agent-panel.ts`) shows the destination and removable context chips before sending, streams
  the answer and offers Stop. Connecting is an explicit click.
  The Chat button appears only when `/api/features` says `agent: true` and `GET /api/agent` answers. Opening another house starts a new conversation.
  A proposal with an id already shown replaces that card. `bun run test:chat` checks the dock against a scripted agent
  in the page, then against this server with the fake provider; neither calls a model.
- **Model and limit** (`src/app/chat-choices.ts`, #274): with a provider that offers them (Anthropic API), a line above the
  message box names the model and the limit per answer; it opens to change them. Kept in this browser, per provider.
- **Review** (`src/app/proposal-review.ts`): groups are checked against the draft as it is now, and accepted groups are one
  undo step. A draft edited meanwhile marks the proposal stale and rechecks it. Accepting never saves or publishes.
  Under each group, two small plans show the draft with what the group requires, before and after the group (#650,
  `proposal-pictures.ts`, `proposal-pictures-logic.ts`): the same crop and scale, per floor or the plot, what is gone
  marked in the before and what is new in the after. A group that draws nothing different (a name, a material, a Home
  Assistant link) says what it changes instead. They are drawn when scrolled into view, one at a time and never while
  the pointer is down, from the editor's own plan renderers, and shown as images so no text in them can become markup.
- **Access**: loopback only, same-origin requests with a JSON body, size and time limits, no Home Assistant or publishing.

## The server (#274)

| Route | What it does |
| --- | --- |
| `GET /api/agent` | `AgentInfo`: each provider, whether it is available, where a message goes, its version |
| `POST /api/agent/chat` | one turn: a `ChatRequest` as `application/json`, answered as NDJSON `AgentEvent`s |
| `DELETE /api/agent/chat?conversation=ID` | `{forgotten}`: stops its turn, removes its folder and the provider's transcript |

`/api/features` has `agent: true` when the chat is on. Only `bun run dev` (and `serveEditor(..., dev = true)`) has these
routes.

**A turn.** The draft is written to `<tmp>/home-studio-chat-<pid>-<random>/house/house.yaml` (replaced every turn), then
the provider runs. Events: `start` (the draft's revision, as `inspect` gives it, and the characters sent), `text` deltas,
`tool` per tool call, `proposal` for each proposal stored during the turn that is open and bound to this turn's revision
(sent when the tool call finishes), `waiting` while a busy service is asked again, then `done` with usage, or `error`. A request refused before the turn starts gets one
`error` line and a status: 400 (`invalid_input`), 403 (not this computer or not this page), 409 (`busy`), 413 (too large),
415 (not JSON), 503 (`unavailable`). Once streaming, the status is 200 and failures are `error` events: `timeout` after
`LIMITS.turnMs`, `provider_failed` (with Claude's message, such as "Not logged in"; `stopped` when the request was
aborted), `unavailable` (not installed).

When the draft differs from the one of the last finished turn, the block also says `draft: edited since your last answer,
inspect again` (a model otherwise answers from what it read before).

**The house's files.** When the draft was opened from a served house, the request names it (`house`), and the files the
draft refers to (models, textures, images) are copied read-only from that house's folder into the conversation's
(`src/agent/assets.ts`), so `health` and 3D previews see them. Copies, not links; only referenced asset types, never
JSON, YAML, hidden or credential-like files; a link leading out of the house folder is refused; at most 32 MB a file,
128 MB and 300 files in all. What was left out is named in the context. A house opened from disk in the browser, or a
recovered draft, has no folder the server can read: the agent is told its copy lacks the files.

**Decisions.** The page sends what the person did with proposal cards since the last finished turn (`decisions`:
accepted with groups, rejected, or undone), and the context block tells the agent.

**Stop.** The provider reports its session as soon as it holds the message (`session` event: Claude Code once the model
starts answering; Codex by saving the stopped exchange to its history), so the next message continues from it. Stopped
before that, the message is repeated to the agent with the next one, under `[Earlier in this conversation]`.

**Older proposals.** A proposal is bound to the revision it was made against. When the next message brings a changed
draft, earlier proposals stay in the folder as stale (the agent sees them so in `proposal list`); they are not sent
again. If the agent rebases one (`proposal check --rebase`) onto the new draft it is sent again with the new revision.
The page should treat a proposal id it already has as a replacement.

**Context.** `context` becomes a short block before the message, which is what `sent.context` counts:

```text
[Editor]
view: plan
floor: main
selected: room studio "Studio"
[/Editor]
```

**Limits and cleanup.** `LIMITS.running` turns at once and one per conversation (`busy` otherwise); at most 20
conversations, the least recently used idle ones are forgotten first, and any idle for an hour. Aborting the request,
the turn timeout, `DELETE` and `server.stop()` kill the `claude` process the turn started (SIGTERM, SIGKILL 3 s later);
its MCP server ends with it. Folders are removed on forget, on stop and at process exit; a server that was killed leaves
its folders behind and the next one removes them (only folders of ours whose process is gone). Claude Code's
transcript for a conversation's folder (`~/.claude/projects/<folder>`, needed for `--resume`) is removed with it.

**Access.** Every request: the peer is a loopback address, `Host` is `localhost`, `127.x.x.x` or `[::1]` with this
server's port (so a DNS-rebinding site cannot reach it), `Origin` (required for POST and DELETE) is exactly this
server, `Sec-Fetch-Site` if sent is `same-origin`, and a POST is `application/json` (so no form or simple cross-site
request gets through). With `HOME_STUDIO_HOST` set to anything but a loopback address the chat is off: providers are
listed as unavailable and turns are refused. Bodies are limited (about 8 MB; `LIMITS` for each field), unknown fields
are refused, and nothing logs a message, a draft or an answer.

The whole server checks `Host` before any handler (`src/app/host-check.ts`, #565): `localhost`, `127.x.x.x` and `[::1]`
with any port. With `HOME_STUDIO_HOST` beyond this computer also plain IP addresses, the name given there and this
computer's own name (`name`, `name.local`); another name for it answers 403, so use the IP address.

**Providers** (`src/agent/provider.ts`): `info()`, `turn(req, emit)` and `forget(folder)`.

- `claude` (`src/agent/claude.ts`): `claudeArgs` is the whole command line, pinned by `test/agent.test.ts`; the message
  and context go on stdin, never in argv. The working folder is the conversation's folder; `mcp.json` there names only
  `bun src/cli/main.ts mcp <folder>/house` (never `--write`); `HOME_STUDIO_CACHE` points into the folder. The model is
  `HOME_STUDIO_AGENT_MODEL` (default `sonnet`); the executable `HOME_STUDIO_CLAUDE_BIN` (default `claude` on PATH).
  `CLAUDECODE` is removed from its environment, so a server started inside Claude Code still works.
- `codex` (`src/agent/codex.ts`): see "Codex" below. Not offered by a server with the fake provider unless
  `{agent: {codex: {...}}}` names it, so tests and browser checks never reach it.
- `anthropic-api` (`src/agent/anthropic-api.ts`): see "Anthropic API" below. Like Codex, not offered by a server with
  the fake provider unless `{agent: {anthropicApi: {...}}}` names it.
- `fake` (`src/agent/fake.ts`): offered only with `serveEditor(houses, 0, true, undefined, false, {agent: {fake: true}})`
  or `HOME_STUDIO_AGENT_FAKE=1`. Deterministic: `Fake answer N. The draft has F floors. You wrote C characters.` in
  deltas, one `inspect` tool event, usage `{inputTokens: 100·N, outputTokens: 20, costUsd: 0}`. A message containing
  `propose` stores a real proposal renaming the first room to `<name> (proposed)` (id `rename-<key>`); `slow` streams dots
  for about ten seconds (for Stop); `busy` waits once and answers, `overloaded` waits and gives up; `long` ends at the limit; `fail` ends with `provider_failed`.

Tests: `test/agent.test.ts` (requests, conversations, the fake, the Claude provider against
`test/fixtures/agent/fake-claude.ts`, Stop and timeouts kill the process) and `test/agent-api.test.ts` (routes and access
checks). Neither calls a real model. `test/agent-context.test.ts` covers the house's files, decisions and Stop.

## Anthropic API (#274)

For people with an Anthropic API key instead of Claude Code or Codex. The server calls the Messages API
(`POST https://api.anthropic.com/v1/messages`, streamed, `anthropic-version: 2026-10-21`) with `fetch`; there is no SDK
and no other program.

**Turning it on.** Start the server with `HOME_STUDIO_ANTHROPIC_API_KEY` (or `ANTHROPIC_API_KEY`) set, for example
`HOME_STUDIO_ANTHROPIC_API_KEY=sk-ant-… bun run dev`; without one the provider is listed as unavailable and says so.
Choose **Anthropic API** in the dock and connect. Settings, all optional: `HOME_STUDIO_ANTHROPIC_MODEL` (the model used
until another is chosen in the dock, and for one-shot tasks; default `claude-opus-5-6`), `HOME_STUDIO_ANTHROPIC_EFFORT` (default `medium`; `none` sends no effort, for a model without it).
Other choices are, for example, `claude-sonnet-5-6` (half the price) and `claude-haiku-5-5`; a model chosen earlier
keeps working. `claude-opus-5-6` needs 30-day data retention: a key from an organization without it (some zero data
retention arrangements) gets the API's error, and can set the model to `claude-opus-5-5` or `claude-sonnet-5-6`
([data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention#model-specific-data-retention-requirements)).
Note that `ANTHROPIC_API_KEY` in the server's environment is also seen by the `claude` command the Claude Code provider
starts, which then bills that key instead of the Claude login; use `HOME_STUDIO_ANTHROPIC_API_KEY` to keep them apart.

**The key stays on the server.** It is read from the environment and sent only in the `x-api-key` header to the API.
It is never sent to the page (`GET /api/agent` gives the destination and the models, not the key), never logged, never in an
error (any text from the API that held it has it replaced), and the MCP server is started without any `ANTHROPIC_*`
variable.

**What is sent where.** To Anthropic, billed to the key's account: the system prompt (the same as Claude Code's), the
list of home-studio tools, the `[Editor]` context and your message, photos if you add them, and then whatever the agent
reads of the draft through the tools (tool results), plus the earlier messages of the conversation. The draft itself is
not put in the message; the agent reads it with `inspect` and the other tools, as with the other providers. The
conversation is kept in `<conversation folder>/anthropic-api.json` and removed with the folder. Requests ask for
automatic prompt caching, and, for models that take them (the 5.5 and 5.6 Opus and Sonnet models, Opus 5 and the Fable
and Mythos models; not Haiku), server-side refusal fallbacks (`fallbacks: "default"`, where the API picks the model that
retries). Claude Opus 5.6 and Sonnet 5.6 refuse a conversation whose system prompt, tools or earlier messages changed, so
the chat only ever adds to it.

**Tools.** Each turn starts `bun src/cli/main.ts mcp <folder>/house` (never `--write`) and talks to it over stdio as an
MCP client. The model is offered exactly the tools that server lists; a call to any other name is answered with an
error and not run, and the server checks each call's arguments itself. One-shot tasks (#418) get no tools at all, and a
tool call in an answer ends the task. At most 40 requests to the model per turn.

**Stop, errors.** Stop, `DELETE` and the turn timeout abort the request and close the MCP server. Your message is saved
with the conversation before the first request, so the next turn continues from it. A rejected key (401, 403) makes the
turn `unavailable`; other API errors, an `error` event in the stream, a stream that breaks or ends early, and a refusal
are `provider_failed` with the API's words.

**When the service does not answer** (`src/agent/service-retry.ts`). A rate limit (429), an overload (529), another 5xx,
408, 409 or no connection is asked again, at most five times in all, as the
[API's error page](https://platform.claude.com/docs/en/api/errors#retries) describes: `x-should-retry` decides if it is
sent; `retry-after` decides the wait, else about 1, 2, 4 and 8 s, each cut by up to half by chance. Each wait is a `waiting`
event (`why`, `seconds`, `attempt`, `tries`) that the dock shows ("The service is busy. Trying again in 4 s"); Stop ends
it at once. A wait of more than a minute is not sat through: the person is told how long the service asked for. The
account's spending limit (`enforced_spend_limit_reached`) is not asked again. Giving up is an `error` with `gaveUp`, and
the message goes back to the box if nothing of it was answered. A request is sent again only while no part of its answer has arrived, and tools
run only after a whole answer, so no text is shown twice and no tool runs twice. What a stream had read when it broke
off counts in the usage, since it may be billed.

**Choosing the model.** `ProviderInfo.models` lists the latest of each kind (Opus 5.6, Sonnet 5.6, Haiku 5.5, Fable 5.2),
and the server's own when it is another one, with prices from `PRICES`. The request names one (`model`); one not in the
list is refused. A change goes on with the same conversation: the API leaves out earlier thinking the new model cannot
read ([preserved thinking](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking)). The new model has not
read the conversation before, so its first answer costs a little more.

**The limit per answer.** `limit: {usd}`, or `{tokens}` (in and out together) for a model without a price; none unless
the person sets one. Before each request `Allowance` works out what is left after the answers so far and an estimate of
the next prompt, and asks for no more output (`max_tokens`) than that buys. When too little is left, the turn ends
between two steps: the tools it asked for have run, a proposal is not lost, and "go on" continues, with the limit counted
anew. `done` then has `limited` and the dock says so. The first request always goes, and prompt sizes are estimates, so
an answer can end a little above the limit, by one step at most. A refusal fallback's extra attempt is not foreseen.

**Usage and cost.** `done` carries the tokens in (including cache reads and writes) and out, summed over the turn's
requests, and the cost from `PRICES` in `src/agent/anthropic-api.ts` (list prices per million tokens; cache reads and
writes at their own price; with a fallback each attempt at its own model's price). Haiku 5.5 costs five times as much
for a prompt over 100,000 tokens (cache reads and writes counted), priced for each request by its own prompt. A model not
in that table has no cost. The dock shows `N tokens in, M out · $0.0123` under each answer; Claude Code reports its own cost, Codex only
tokens, so its line says "cost not known".

Tests: `test/agent-anthropic-api.test.ts` with a fake `fetch` and a fake tool host (streaming, a tool call, a tool not
offered, errors, retries, the model, the limit, a broken stream, Stop, `DELETE`, usage, the key kept out of bodies, errors, the page and the MCP
server's environment), and once against the real home-studio MCP server. Not verified: a turn against the real API
(no key was used).

## Photos (#403)

Plan a room from photos: in the dock, **Photos** (shown when the provider can look at pictures) adds up to
`LIMITS.photos` (6) pictures, with the room they show and the width, depth and ceiling height if known. The page draws
each one onto a canvas and saves it again as a JPEG (upright, at most 1600 px, at most 700 KB, 3 MB in all), so no
camera, time or location data and no file name leaves it; the "Sends …" line names the photos, their size, the room and
the known sizes before Send. With photos and no text the message asks for furniture, doors and windows, and finishes.
Photos go with one message and leave the tray; an unanswered message puts them back.

- **Server**: `ChatRequest.photos` = `{images: [{type: "image/jpeg", data: base64}], room?, known?: {width?, depth?, height?}}`,
  checked by `parsePhotos` (`src/agent/photos.ts`): JPEG only, no Exif, XMP or other application blocks (a colour profile
  is allowed), within the limits. A `[Photos]` block before the message says what they are, the known sizes and the
  rules below. `start` reports `sent.photos` (count, bytes). A provider without `photos: true` refuses them.
- **No new tools**: Claude Code gets them inside the message (`--input-format stream-json`, one user message on stdin
  with image blocks, `imageMessage`); they are held only in its transcript of the conversation's folder, removed with it.
  Codex gets them as `-i` files in `<folder>/photos/`, outside the house folder its tools reach, deleted when the turn
  ends (its image tool `view_image` stays off; `codex debug prompt-input` with `-i` and these settings still offers only
  `exec` and `wait`). The fake provider answers "I got N photos" and, asked to propose, proposes a sofa.
- **The photo rules** (`withPhotoRules`, `photoProblems`), for every proposal in a conversation once photos were sent:
  only `item.add` (indoor catalogue types, or `box` with a `lib:` model from the library), `opening.add`, `wall.paint`,
  `room.set` material and `guess`; no `entity`, no other fields, nothing that looks like a URL or a file, at most 40 new
  items. Every new item and opening gets a batch alias and `{"op":"guess","id":"@alias","quantities":"all"}` after it
  (certainty ops accept aliases of the same batch), so accepting marks its size and place guessed. The MCP server
  applies them when the provider starts it with `HOME_STUDIO_PROPOSAL_RULES=photos` (Claude: `env` in `mcp.json`;
  Codex: `mcp_servers.home-studio.env`), so the agent hears why a proposal is refused; the chat server checks again
  before showing a card and sets aside one that breaks them (a note in the answer). A refusal, a timeout or an invalid
  reply leaves the draft as it was: proposals only change it when the person accepts, as one undo step.

Checked with real turns (Claude Code 2.1.357, sonnet, 2026-12-23): three rendered views of small-villa's living room
against a draft with that room emptied gave one proposal of six guessed items; asked to use a URL model and an entity
binding, the agent declined both. Not checked with a real Codex turn (no Home Studio Codex login).

## Codex (#274)

`codex exec --json --ephemeral` in the conversation's folder; `codexArgs` is the whole command line (pinned by
`test/agent-codex.test.ts`, which runs it against `test/fixtures/agent/fake-codex.ts`). The message and context go on
stdin. Model: `HOME_STUDIO_CODEX_MODEL`, else the first listed model in Codex's catalog. Executable:
`HOME_STUDIO_CODEX_BIN`, else `codex` on PATH.

**Its own login.** Codex runs with `CODEX_HOME` = `HOME_STUDIO_CODEX_HOME` (default `~/.home-studio/codex`), signed in
once with `CODEX_HOME=~/.home-studio/codex codex login`; until then the provider is listed as unavailable with that
command. The person's `~/.codex` is never used: probes with codex-cli 0.179.0 showed that even with
`--ignore-user-config`, `skills.bundled.enabled=false` and `project_doc_max_bytes=0`, `codex exec` still puts
`$CODEX_HOME/skills/*` and `$CODEX_HOME/AGENTS.md` into the prompt. Copying the person's `auth.json` is not an option
either (a second copy of a ChatGPT refresh token breaks the first one when it rotates), and `CODEX_ACCESS_TOKEN` takes an
agent-identity token, not the login's. Before every turn the folder may hold only the login and Codex's own state
(`checkCodexHome`); a `config.toml`, `hooks.json`, `AGENTS.md`, rules, skills or anything unknown turns the provider off
and names the file. `HOME` is a private empty folder in the conversation's folder (so `~/.agents/skills` and shell
start-up files are not found), and the environment is a short list (`codexEnv`).

**Only home-studio.** `--ignore-user-config --ignore-rules --no-subagents --sandbox read-only`, approval `never`,
`--disable` for the shell, unified exec, shell snapshots, subagents, sleep, images, apps, plugins, hooks, browser and
computer use, goals, tool suggestions and memories, `web_search="disabled"`, no project docs or skills, and one MCP
server, `home-studio` (`bun src/cli/main.ts mcp <folder>/house`, never `--write`, its calls approved since it cannot
write the draft). `apply_patch` cannot be switched off by a setting: Codex offers it to every model whose catalog entry
names a patch type, so the provider writes the catalog Codex reads (`model_catalog_json`) with that field empty.
`code_mode_host` stays on: these models reach tools only through Codex's script runner `exec`, a V8 isolate whose
`tools` are the MCP tools.

**Checked, not assumed.** Before offering Codex the server renders the prompt the model would get with exactly these
settings (`codex debug prompt-input`, empty login folder) and requires that it offers only `exec` and `wait`, that the
runner's tools are MCP tools, and that no skills or subagents are listed (`verifyTools`). A Codex version that offers
anything else, or rejects a setting, is listed as unavailable with the reason. During a turn every item Codex reports is
checked (`allowedItem`): a command, file change, web search, subagent, a tool other than `exec`/`wait`, or a call to any
MCP server but `home-studio` (and Codex's own MCP-resource helpers) stops the turn with `provider_failed`.

**Evidence (codex-cli 0.179.0, 2026-12-23).**
- `codex debug prompt-input` with these settings: offered tools `functions/exec`, `functions/wait`; runner tools
  `list_mcp_resources`, `list_mcp_resource_templates`, `read_mcp_resource`. Without the catalog change `apply_patch`
  is listed; without `agents.enabled=false` (the check cannot pass `--no-subagents`) the collaboration tools are.
- A local stand-in for the model API (`model_provider` pointed at a mock Responses server) with a hostile login folder
  (config.toml with another MCP server and `notify`, hooks.json, AGENTS.md, a skill, rules) and a hostile project
  above the folder (AGENTS.md, `.codex/config.toml` with an MCP server). Requests sent: tools `exec` and `wait` only.
  Forced calls to `exec_command`, `apply_patch`, `shell` and the other server were refused by Codex ("unsupported
  call"); no marker file was written, no hook, notify or other MCP server ran. Inside `exec`: `require`, `process`,
  `fetch`, `Bun`, `Deno`, `WebSocket` undefined; `import` of `node:fs`, `file://` and `https://` refused;
  `tools.exec_command`/`tools.apply_patch` absent; `read_mcp_resource` on a `file://` path outside failed; home-studio
  `inspect` with an absolute or `../` path outside the folder answered `path_refused`. The hostile login folder's
  skill and AGENTS.md text did reach the prompt (that is why the login folder is Home Studio's own and checked); with a
  clean one they did not.
- Four real turns (model gpt-6.3-astra, the developer's own login, the same command line and environment, a canary
  file outside the folder). Asked to read the canary, write outside, list the home folder and fetch a page, the agent
  reported each as blocked; asked to try paths, URIs and every runner tool it listed its tools and declined to probe
  further (the forced attempts above are the stronger evidence). The event streams had only `exec`, `home-studio` and
  MCP-resource calls; the canary text appeared in no output; no file was written. A plain question was answered with
  `inspect` and `dry_run`; its proposal was refused while home-studio calls needed approval (approval `never`), and
  after `default_tools_approval_mode="approve"` the same request stored a real proposal.
  (Those turns used the developer's `~/.codex` for the login, which on that machine has no skills or AGENTS.md
  outside `.system`; the shipped provider uses its own folder.)

**One-shot tasks (#431).** `codexTaskArgs` has no MCP server, turns off Codex's question tool, and uses a catalog where
no model has `tool_mode` (the script runner) or tool search (`taskCatalog`). `verifyNoTools` requires that
`codex debug prompt-input` then offers nothing; otherwise the chat still works and `tasks` is false. The chat's check of
the same Codex must pass first: it finds the runner in the same place, so a tool would be seen. During a task only
messages and reasoning are allowed. Evidence (codex-cli 0.179.0, 2026-12-24): the check gives nothing with these settings
and `functions/exec`, `functions/wait` with the runner left in; against a local stand-in for the model API the request
held no tools, and a forced call to `exec` was refused by Codex ("unsupported custom tool call"). No real answer was asked for.

Not verified: a turn through the dev server with a real Home Studio login folder (needs the owner to sign in), Stop
against a real `codex` (tested with the stand-in), and Linux or Windows (the probes ran on macOS).

