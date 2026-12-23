# Chat in the editor

A docked chat that asks a local agent about the draft you are editing (#273–#275). Nothing is built yet beyond the
contract in `src/agent/protocol.ts`; this page is the design that the parts follow.

- **Server** (`src/agent/`, `src/app/agent-api.ts`, development server only). Each conversation gets a temporary folder
  holding a copy of the draft as `house.yaml`. The provider runs there with `home-studio mcp <folder>`, without `--write`.
  Proposals the agent creates are read back from the folder and sent to the page. Real house files are never touched.
- **Claude Code provider**: the installed `claude` command, headless (`-p --output-format stream-json`), with
  `--mcp-config` + `--strict-mcp-config` for this server only, `--tools ""` (no shell, files or web),
  `--allowedTools mcp__home-studio`, `--setting-sources ""`, its own `--system-prompt`, and `--resume` to continue. It uses
  the login Claude Code already has. A **fake** provider with scripted answers serves tests.
- **Page**: the dock (`src/app/agent-panel.ts`) shows the destination and removable context chips before sending, streams
  the answer and offers Stop. Connecting is an explicit click.
- **Review** (`src/app/proposal-review.ts`): groups are checked against the draft as it is now, and accepted groups are one
  undo step. A draft edited meanwhile marks the proposal stale and rechecks it. Accepting never saves or publishes.
- **Access**: loopback only, same-origin requests with a JSON body, size and time limits, no Home Assistant or publishing.
