# Asking the AI for one thing

A button in a tool sends an input, the AI answers once, the server checks the answer and returns a typed result (#418).
The kinds are `furniture` (words, photos and/or a link become a `ModelSpec`, furniture as measured parts, #418) and,
from #419, `material`, `furnish` and `sketch`. Server only, on the development server; the contract is
`src/agent/task-protocol.ts`.

## Contract

`POST /api/agent/task` takes a `TaskRequest` as `application/json` and answers with one `TaskEvent` per line:
`step` (`reading_link`, `asking`, `checking`, `fixing`), `link`, `result`, then `done` or `error`. Aborting the request
stops it. Refused requests get one `error` line with a status, as the chat's do (`docs/agent-chat.md`). Unknown fields
are refused. `change` needs `text`; otherwise at least one of text, link and photos. Sizes given must hold in the answer.

`GET /api/agent` says `tasks: true` for providers that can do this: Claude Code, the fake, and Codex when its check finds
no tool left (`verifyNoTools`, `docs/agent-chat.md`, "One-shot tasks"). Fake answers: a shelf, a plank floor, four pieces against the walls (`crowd`: all in one spot) and a two-room plan
(`nomeasure`: asks for a measurement); text with `bad` is wrong once, `never` always, `slow` waits, `fail` fails.

The person's own library needs no AI (`src/app/library-api.ts`): `GET /api/library/models` → `{models, warnings}`,
`PUT`/`DELETE /api/library/models/<id>`, one file each in `<config>/library/` (`HOME_STUDIO_CONFIG` moves it). A file
that cannot be read is left out and named in `warnings`. `/api/features` says `library: true`.

## The kinds of #419

In the editor each opens a window that is not modal (`src/app/ai-card.ts`): it says what will be sent, has Stop, and
shows the answer as something to accept. Nothing is in the house before that, and accepting is one undo step. The plan
and 3D show the draft through `ed.hold(commands)` (`Editor.live` with something to fall back to).

| Kind | Sent to the AI | Answer, and its checks | Accept |
|---|---|---|---|
| `material` (Materials ▸ New with AI…) | words, photos, what a linked page says; when changing, the material shown | name, `#rrggbb`, one of the views' patterns, `scale` 0.25 to 6, rough, metal, kind; no other field, no picture texture. Previewed on the selected wall, room floor or item | `material.add` |
| `furnish` (a room's Properties, or Furniture with a room selected) | words, photos, and `RoomContext`: outline, walls, doors' swings and ways through, windows, what stands there (catalogue type or `other`), the types that may be placed with sizes. Metres from the room's own corner; no names, ids, entities or place (`src/app/ai-room-context.ts`, and the server takes numbers and catalogue ids only) | up to 30 `{type, at, rot, size?, color?}`; size within 0.6 to 1.6 of usual (library models 0.85 to 1.15); inside the room, not in walls, not overlapping, doors and ways through free, nothing tall before a window (`src/geom/furnish-fit.ts`). What fails goes back; after the last try it is left out and named. The editor checks again, and unticks pieces the layout check says shut a walkway | `item.add` for the ticked ones; what was there is not touched |
| `sketch` (an empty floor's card, or the Rooms tool) | words and at least one picture; nothing of the house | walls, rooms, doors and windows in metres, at most 60/20/50, tried on an empty house; or `needMeasurement`. Sizes not `read` from the sketch or the words are marked `guessed`, never `confirmed` | walls, openings, rooms and marks (`src/app/sketch-commands.ts`); on a floor with walls, placed 2 m to the east |

Not done: the person's own library pieces are not offered when furnishing (their names are free text); ceiling slopes
are not checked; a sketch cannot be changed in place (ask again with more words).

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

Tests: `test/agent-task.test.ts`, `test/agent-ai-tools.test.ts`, `test/browser/ai-tools.ts`, `test/agent-link.test.ts` (no network), `test/agent-library.test.ts`.
