# Asking the AI for one thing

A button in a tool sends an input, the AI answers once, the server checks the answer and returns a typed result (#418).
The first kind is `furniture`: words, photos and/or a link become a `ModelSpec`, furniture as measured parts. Server
only, on the development server; the contract is `src/agent/task-protocol.ts`.

## Contract

`POST /api/agent/task` takes a `TaskRequest` as `application/json` and answers with one `TaskEvent` per line:
`step` (`reading_link`, `asking`, `checking`, `fixing`), `link`, `result`, then `done` or `error`. Aborting the request
stops it. Refused requests get one `error` line with a status, as the chat's do (`docs/agent-chat.md`). Unknown fields
are refused. `change` needs `text`; otherwise at least one of text, link and photos. Sizes given must hold in the answer.

`GET /api/agent` says `tasks: true` for providers that can do this: Claude Code, the fake, and Codex when its check finds
no tool left (`verifyNoTools`, `docs/agent-chat.md`, "One-shot tasks"). Fake answers: a shelf of the given size; text with `bad` is wrong once, `never` always, `slow` waits, `fail` fails.

The person's own library needs no AI (`src/app/library-api.ts`): `GET /api/library/models` → `{models, warnings}`,
`PUT`/`DELETE /api/library/models/<id>`, one file each in `<config>/library/` (`HOME_STUDIO_CONFIG` moves it). A file
that cannot be read is left out and named in `warnings`. `/api/features` says `library: true`.

## Safety

- The same access checks as the chat (this computer, this page, JSON, size limits); off when the server listens beyond
  this computer. The same limit of answers at once, shared with the chat. Each answer has `TASK_LIMITS.turnMs`.
- Claude Code runs `claudeTaskArgs`: no MCP server, `--tools ""`, no settings; should it list or call a tool anyway, it
  is stopped. It works in a new private folder. Folder and transcript are removed when the task ends. Nothing is logged.
- Codex runs `codexTaskArgs`: the chat's limits, no MCP server, and a model catalog without the script runner and tool
  search. It keeps no session; asking again repeats what was said and the pictures from the task's own folder.
- The answer is one JSON object that passes the model check, or it is asked for again (`TASK_LIMITS.retries`). Nothing
  else comes back, so text on a page can at most spoil the piece.

### Links (`src/agent/link.ts`)

Fetched only when the person gave the link. http(s), default ports, no credentials, at most 5 redirects, each checked
anew. The name is resolved here; every address must be public and outside this computer's own networks; the socket
connects to a checked address with the name kept for `Host`, SNI and the certificate check, so a second lookup cannot
redirect it (DNS rebinding). Byte and time limits apply while reading; content types and picture bytes are checked;
pictures lose their metadata. The request carries no cookie or referrer and a User-Agent that says nothing. The AI gets
the title, description, JSON-LD product fields, the lines about sizes (about 6,000 characters) and one picture, marked
as data. No script is run, so a page drawn entirely by scripts gives little. A site that refuses is not worked around.

Known limits: the router's own public IPv4 address counts as public; proxies from the environment are not used;
pictures are not resized (over 3.7 MB or 8000 px they are left out) and a JPEG's Exif rotation is lost with its Exif.

## Adding a kind

1. Add the name to `TaskKind`, its input and its `result` event to the contract.
2. Write `src/agent/tasks/<kind>.ts`: a `Task` (`parse`, `system`, `build`, `check`, `again`).
3. Add it to `TASKS` in `src/agent/tasks/index.ts`, and a scripted answer in `src/agent/fake.ts`.

Tests: `test/agent-task.test.ts`, `test/agent-link.test.ts` (no network), `test/agent-library.test.ts`.
