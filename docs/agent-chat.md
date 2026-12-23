# Chat in the editor

A docked chat that asks a local agent about the draft you are editing (#273–#275). The contract is
`src/agent/protocol.ts`; the server (#274) and the dock (#273) are built, the review is being built against them.

- **Server** (`src/agent/`, `src/app/agent-api.ts`, development server only). Each conversation gets a temporary folder
  holding a copy of the draft as `house.yaml`. The provider runs there with `home-studio mcp <folder>`, without `--write`.
  Proposals the agent creates are read back from the folder and sent to the page. Real house files are never touched.
- **Claude Code provider**: the installed `claude` command, headless (`-p --output-format stream-json`), with
  `--mcp-config` + `--strict-mcp-config` for this server only, `--tools ""` (no shell, files or web),
  `--allowedTools mcp__home-studio`, `--setting-sources ""`, its own `--system-prompt`, and `--resume` to continue. It uses
  the login Claude Code already has. A **fake** provider with scripted answers serves tests.
- **Page**: the dock (`src/app/agent-panel.ts`) shows the destination and removable context chips before sending, streams
  the answer and offers Stop. Connecting is an explicit click.
  The Chat button appears only when `/api/features` says `agent: true` and `GET /api/agent` answers. Opening another house starts a new conversation.
  A proposal with an id already shown replaces that card. `bun run test:chat` checks the dock against a scripted agent
  in the page, then against this server with the fake provider; neither calls a model.
- **Review** (`src/app/proposal-review.ts`): groups are checked against the draft as it is now, and accepted groups are one
  undo step. A draft edited meanwhile marks the proposal stale and rechecks it. Accepting never saves or publishes.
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
(sent when the tool call finishes), then `done` with usage, or `error`. A request refused before the turn starts gets one
`error` line and a status: 400 (`invalid_input`), 403 (not this computer or not this page), 409 (`busy`), 413 (too large),
415 (not JSON), 503 (`unavailable`). Once streaming, the status is 200 and failures are `error` events: `timeout` after
`LIMITS.turnMs`, `provider_failed` (with Claude's message, such as "Not logged in"; `stopped` when the request was
aborted), `unavailable` (not installed).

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

**Providers** (`src/agent/provider.ts`): `info()`, `turn(req, emit)` and `forget(folder)`.

- `claude` (`src/agent/claude.ts`): `claudeArgs` is the whole command line, pinned by `test/agent.test.ts`; the message
  and context go on stdin, never in argv. The working folder is the conversation's folder; `mcp.json` there names only
  `bun src/cli/main.ts mcp <folder>/house` (never `--write`); `HOME_STUDIO_CACHE` points into the folder. The model is
  `HOME_STUDIO_AGENT_MODEL` (default `sonnet`); the executable `HOME_STUDIO_CLAUDE_BIN` (default `claude` on PATH).
  `CLAUDECODE` is removed from its environment, so a server started inside Claude Code still works.
- `fake` (`src/agent/fake.ts`): offered only with `serveEditor(houses, 0, true, undefined, false, {agent: {fake: true}})`
  or `HOME_STUDIO_AGENT_FAKE=1`. Deterministic: `Fake answer N. The draft has F floors. You wrote C characters.` in
  deltas, one `inspect` tool event, usage `{inputTokens: 100·N, outputTokens: 20, costUsd: 0}`. A message containing
  `propose` stores a real proposal renaming the first room to `<name> (proposed)` (id `rename-<key>`); `slow` streams dots
  for about ten seconds (for Stop); `fail` ends with `provider_failed`.

Tests: `test/agent.test.ts` (requests, conversations, the fake, the Claude provider against
`test/fixtures/agent/fake-claude.ts`, Stop and timeouts kill the process) and `test/agent-api.test.ts` (routes and access
checks). Neither calls a real model.
