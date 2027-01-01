# AGENTS.md — mind-goblin

## What this is

A local-first AI assistant CLI. It runs an agentic loop (tool-calling chat) against an OpenAI-compatible API (defaults to Ollama). Includes a REPL, voice input/output, sub-agent forking, and a cancellation system.

## Language & Runtime

- **Plain JavaScript (ESM)** — no TypeScript, no build step.
- **Node.js ≥ 20** — uses `using` declarations, `node:test`, `node:assert`.
- Types are expressed via **JSDoc** comments, checked by `tsc --noEmit`.

## Commands

| Task             | Command                                             |
| ---------------- | --------------------------------------------------- |
| Run tests        | `npm test` (runs `node --test "test/**/*.test.js"`) |
| Lint + format    | `npm run lint` (eslint --fix + tsc --noEmit; prettier runs via eslint-plugin-prettier) |
| Run the REPL     | `node src/cli.js chat`                              |
| One-shot query   | `node src/cli.js think "prompt"`                    |
| Transform a file | `node src/cli.js transform "prompt" file.js`        |
| Serve the web UI | `node src/cli.js web [port]` (default 6463)         |
| Shell completions | `node src/cli.js completion bash\|zsh\|fish`         |

## Workflow

When making code changes:

1. **Write tests for new features.** Every new tool, command, or non-trivial function gets a test file in `test/`. Don't ship features without tests.
2. **Run `npm run lint` after each logical code change.** Fix any lint or type errors before moving on.
3. **Run `npm test` when you're done.** All tests must pass before the work is considered complete.

## Project Structure

```
src/
  index.js          Goblin class — the agentic loop (crank/query)
  context.js        Context class — shared session state (goblin, messages, session)
  tools.js          Tools registry — loads, subsets, calls tools
  tools/            One file per tool (see "Tools" below)
  commands.js       Commands registry for REPL slash-commands
  commands/         One file per command (see "Commands" below)
  cli.js            CLI entry point (commander-based)
  repl.js           Interactive REPL (node:readline, REPLContext extends Context)
  cancel.js         Escape-key → AbortSignal resource
  utils.js          chat() API call, fetchContextWindow(), config loading (rc + XDG)
  sessions.js       Session persistence (JSONL in XDG data dir)
  session-utils.js  Shared session helpers (message compaction)
  listen.js         Voice input mode (sherpa-onnx)
  policy.js         Policy typedef + DEFAULT_POLICY — live tool-policy flags (allowLocal, allowAll, showThinking), mutable via /set
  ansi.js           Terminal helpers (bell, colors)
  progress-logging.js  Progress display utilities
  completer.js      REPL tab-completion glue
  completion.js     Shell tab completion (script generation + completeLine)
  confirm.js        Confirmation prompts
src/web/
  server.js         node:http server: GET / (index.html), POST /chat (crank)
  index.html        Minimal browser UI; owns conversation state in localStorage
.agents/skills/
  making-tools/SKILL.md    Agent Skill: how to write a new tool
  making-skills/SKILL.md   Agent Skill: how to install a skill for a user
  adding-commands/SKILL.md Agent Skill: how to write a new command
test/
  *.test.js         node:test suites
  helpers.js        Shared test fixtures (makeContext)
```

## Key Conventions

### Tools (`src/tools/*.js`)

Each tool file exports:

- `name` — snake_case string, must match filename
- `description` — shown to the LLM
- `parameters` — JSON Schema object for tool args
- `readonly` — boolean; `true` if safe in readonly mode
- `default` — the tool function: `(parameters, context, signal) => result`

The `context` parameter is a `Context` instance (from `src/context.js`) providing access to `context.goblin` (the agent, for `fork()` etc.), `context.messages` (conversation history), and `context.goblin.readonly`. The `signal` parameter is an `AbortSignal` for cancellation. Always pass it through to any async operation (fetch, exec, etc.).

Register new tools by adding a `tools.loadTool("name")` line in `src/tools.js` → `Tools.default()`.

### Commands (`src/commands/*.js`)

Each command file exports:

- `name` — trigger prefix (e.g. `"/compact"`, `"!"`)
- `default` — `(line, context, commands, signal?) => void | Promise<void>`
- `complete` — `(prefix, context) => string[] | Promise<string[]>` (optional)

Register new commands by adding a `commands.load("name")` line in `src/commands.js` → `Commands.default()`.

`/set` shows or changes live session params: policy flags (`allowLocal`, `allowAll`, `showThinking` — stored on a mutable `Policy` object in `REPLContext`, exposed via `context.policy`, re-read at every tool call by `makeProgressLogging`), sampling params (`temperature`, `top_p`, `top_k`, `max_tokens`, `seed` — written to `goblin.config`), `maxIterations`, `debug`, and `readonly` (one-way: can only be enabled mid-session; it re-filters `goblin.tools`). `model` takes a **preset name** from the live `goblin.config.models` record (same semantics as `--model`) and merges the preset into the config in place. When adding a live-togglable param, register it in the `SETTABLE` map in `src/commands/set.js`.

### Context (`src/context.js`)

The `Context` class is the shared session state passed to tools and commands. It holds:

- `goblin` — the `Goblin` agent
- `session` — persistence (nullable for ephemeral contexts)
- `messages` — the conversation history array

`REPLContext` (in `repl.js`) extends `Context` with terminal-specific features (logger, confirm, readline history).

`Goblin.crank(messages, options)` accepts `options.context` — if provided, it's passed to tools. If omitted, a minimal `Context(this, null)` is created as a fallback. `Context.crank()` always passes itself.

### Cancellation

- `AbortSignal` threads through: REPL → `Goblin.crank()` → `chat()` / tool calls.
- Interactive cancellation uses `makeCancelSignalResource(input)` which returns a `CancelResource` (`{signal, [Symbol.dispose]}`). Use `using` for auto-cleanup.
- Tools should accept and forward the `signal` to any blocking operations.

### Readonly Mode

- `Goblin({ readonly: true })` filters tools to only those with `readonly = true`.
- `shell_command` is marked readonly but self-restricts to an allowlist internally.
- `Goblin.fork({ readonly })` can override for sub-agents.
- **`--allow-all`.** A global CLI flag / `allowAll` config key. When true, `buildOptions()` forces `readonly` off (allow-all always implies full write access), and `makeProgressLogging({ allowAll })` skips every confirmation prompt — writes/edits anywhere and dangerous shell commands run without asking. It is threaded into the REPL via `REPLContext` options; `listen` mode has no interactive confirm so the flag only affects readonly there.

### Skills (agent skills, https://agentskills.io/specification)

- `Skills` (`src/skills.js`) discovers `<dir>/<name>/SKILL.md` files across a priority chain (later silently overwrites earlier): bundled `src/skills/` → `configDir/skills` → `conf.skillsDirs` extras → `./.agents/skills` → `./.claude/skills`.
- `Goblin` takes a `skills` option (default `null` = off). When set, `makeSystemPrompt()` (assembles DEFAULT_SYSTEM + AGENTS.md + skills catalog + memory) lists name + description — **no paths**. The AGENTS.md text comes from `loadAgentsMd()` (`utils.js`), which falls back in priority order: `AGENTS.md` → `CLAUDE.md` → `QWEN.md` → `GEMINI.md` → `.cursorrules` → `DEVELOPMENT.md`.
- Loading/unloading is message-based: `Skills.loadInto(name, messages)` appends a simulated `read` tool call with a `skill_`-prefixed id (raw file content), `findActive(messages)` returns a `Set` of loaded names, `unloadFrom(name, messages)` removes them. State lives in the messages, so it survives session resume.
- Both the model and the user can drive it: `skill`/`unskill` tools (take a name, dedupe on load, readonly-safe) and `/skill`/`/unskill` commands (same dedupe).

### Web (`src/web/server.js`)

- `startWebServer({ goblin, port = 6463, host = "0.0.0.0", goblinOptions })` — `node:http`, no deps. The `web` CLI command passes `buildOptions()` as `goblinOptions`; tests pass a pre-built `goblin`.
- **Shared frontend libraries.** `GET /lib/<file>` serves the ESM modules in `src/web/lib/` as `text/javascript` (same traversal guard as apps). `index.html` is a `<script type="module">` that imports from there, and apps may import `/lib/*.js` too. Current libs: `markdown.js` (line-based markdown → flat list of block vnodes, pure/node-testable) and `vdom.js` (`mount(vnode) → Node` — the trust boundary: `createTextNode` for all text, tag/attribute whitelists, `sanitizeUrl()` on `href`/`src`). VNode shape: plain strings are text nodes, `{tag, attrs?, children?}` are elements.
- **Stateless by design.** `POST /chat` takes `{ messages }` (the full history, owned by index.html's localStorage) and responds with an `application/jsonl` stream: one `{"type":"message","message":m}` line per message pushed during the crank (via `onmessage`, system prompt included — the browser filters system for rendering but keeps it in `messages` for inference caching), terminated by `{"type":"done","messages":[...]}` with the full post-crank history. A crank error after streaming starts ends the stream with `{"type":"error","error":...}`. The goblin is a persistent instance but holds no conversation state; the browser is the source of truth.
- The default goblin runs with `thinkingHistory: true` (so crank mutates the request's array in place), the default `Skills.default()`, `memoryFile: null`, and an `extraSystemPrompt` (a `Goblin` constructor option, nullable) telling it it's in a web session and where `index.html` lives.
- Safety is enforced by an `onbeforetool` guard (`makeGuard()`), not progress-logging: shell commands failing `shell_command.check()` and write/edit paths outside cwd are rejected (thrown → recorded as a tool error the model sees). No confirm prompts exist in web mode. `check()`/`isAllowed()` accept an optional second arg `extraCommands` — additional allowlist entries with the same prefix semantics — so callers can extend the list at runtime; the web guard uses this to auto-allow `git commit`/`git add`/`git rm` (hardcoded `WEB_SHELL_ALLOWLIST` in `server.js`).
- Cancellation is tied to the HTTP request (`res` `close` → abort). No timeouts, no auth — intended for trusted local networks.

### Shell Completion

- `completion <shell>` prints a bash/zsh/fish script; the scripts re-invoke the CLI via the hidden `__complete [line]` command (passed after `--` so lines starting with `--` parse as data). All completion logic is in `completeLine(program, line, providers)` (`src/completion.js`) — test it directly, no shell needed.
- Dynamic values come from the `completionProviders` map in `cli.js`, keyed by option `attributeName()` (`session`, `model`) for option values and by command path (`"sessions delete"`) for positional args.
- Generated scripts call the binary by `program.name()` (`mind-goblin`) — they assume it is on PATH.

### Config

- Loaded via `rc("mindgoblin", defaults)` → reads `~/.mindgoblinrc` (ini format).
- XDG paths for data/sessions: `~/.local/share/mindgoblin/`.
- **`MIND_GOBLIN_SEARCH_RATE_LIMIT`.** Env var (ms) overriding the `search_web` tool's minimum delay between searches (default 30000). Tests set it to `0`.
- **Model presets.** The `models` key in config is a record of preset names → partial config overrides. Top-level params are auto-copied into `models.default` on load. The `--model <name>` CLI flag selects a preset via `resolveModel()` in `utils.js`. The resolved config is passed to `Goblin` as `config` and threaded to `chat()`.
- **Voice trigger.** `listenTrigger` config key (default `"execute"`, also a `--trigger` CLI flag on `listen`). `listen` mode buffers transcribed speech and only cranks when the user says the trigger phrase; buffered lines are merged into the most recent USER message via `mergeUserMessages()` (in `listen.js`). Ctrl+C drops any unflushed buffer.
- **CLI → Goblin options flow.** `cli.js` has a `buildOptions()` helper that merges `conf` + `program.opts()` + command opts + resolved `config`. Command action handlers (`repl`, `listen`) receive this flat object — they do NOT import `program` or `conf` directly.

### Design

- **Configurable over hardcoded.** New features that involve file paths, URLs, or tunable settings should be constructor options with a corresponding entry in `Config`/`DEFAULT_CONFIG`. Never hardcode paths in the implementation.
- **Opt-in by default.** New features with side effects (writing files, network calls) default to `null` (off). The caller opts in explicitly.
- **`null` means disabled.** Use `null` (not `undefined`) as the "off" sentinel for optional features. Guard with a truthy check (`if (this.x)`).
- **Readonly-aware prompts.** When the system prompt includes instructions for a feature, provide different wording for readonly mode (e.g. "you can read but not modify" vs. "use write_file to update").

### Testing

- Uses built-in `node:test` + `node:assert/strict`.
- No mocking framework. Tests are self-contained.
- `test/helpers.js` exports `makeContext(t)` which builds a `REPLContext` with a temp session dir and registers cleanup via `t.after()`.
- Run a single file: `node --test test/specific.test.js`

## Code Style

- No semicolons? **Wrong** — semicolons are used. Prettier handles formatting.
- `import`/`export` (ESM), never `require`.
- JSDoc on all exported functions/classes. `@ts-expect-error` sparingly.
- **`@import` for cross-file types.** Use `/** @import {Type} from "./module.js" */` at the top of the file, then reference the bare name in JSDoc. Never use inline `import('./module.js').Type` in JSDoc annotations.
- **Dynamic imports for heavy deps.** Third-party packages with significant load time (e.g. `execa`, `undici`, `node-notifier`, `turndown`, `@mixmark-io/domino`, `clipboard-sys`) should be imported dynamically inside the function that uses them, not at module top level. This keeps CLI startup fast. Builtin `node:*` modules and tiny pure-JS deps (e.g. `striptags`) are fine as static imports.
- Private class fields use `#` (e.g. `#tools`, `#descriptions`).
- Error messages are user-facing — keep them helpful but concise.

## Commit Messages

Conventional Commits style: `type: summary`.

| Type       | Use for                                                    |
| ---------- | ---------------------------------------------------------- |
| `feat`     | New capabilities (tools, commands, CLI options)            |
| `fix`      | Bug fixes, edge cases, incorrect behavior                  |
| `refactor` | Restructuring without behavior change                      |
| `perf`     | Performance improvements                                   |
| `test`     | Adding or fixing tests                                     |
| `docs`     | Documentation changes (including AGENTS.md, README, .agents/skills/) |
| `chore`    | Housekeeping — formatting, deps, type fixes, config        |

Rules:

- **Check `git status` before committing.** Stage only the files you meant to change (explicit paths, not `git add -A`), so untracked or unrelated files don't get swept in.
- **One line.** Short, natural description. No trailing period.
- **No scope.** The type prefix is enough. (Rare exceptions exist but the norm is no scope.)
- **Name the thing.** Lead with the feature/command/tool being changed:
  - `feat: /compact accepts a count to compact only the oldest n messages`
  - `feat: add amount option to clear command`
  - `fix: proper formatting for confirm string`
  - `chore: format tests`
- Don't prefix with "WIP" or "update" — commit in logical units.
- **Confirm with the user before committing.** Show the final diff (or a summary of changes) and get explicit approval before running `git commit`. Never commit without the user's go-ahead.

## Keeping AGENTS.md Current

Update this file whenever you make a change that would cause a _new_ agent (or a future-you with amnesia) to do something wrong or waste time. Specifically:

**Update when:**

- A new source directory or top-level module is added
- A tool or command changes its contract (new required params, different return shape)
- A build/test/lint command changes
- A new external dependency changes the dev workflow (e.g. needs a native binary, env var)
- A convention is established or retired (e.g. "we now use X instead of Y")
- A gotcha is discovered that cost time to figure out

**Don't update for:**

- Internal refactors that don't change external contracts
- Bug fixes that don't alter structure
- Content changes within existing files

The test: _"Would an agent reading only this file make a mistake or get confused?"_ If yes, update it.

## Logo

The logo lives in `logo.svg` (source of truth). To update it:

1. Edit `logo.svg` directly (concentric circles, centered at 333,333, viewBox 666x666).
2. Re-render the PNG: `rsvg-convert -w 666 -h 666 logo.svg -o logo.png`
3. `logo.png` is referenced in `README.md` — no path change needed.

## Gotchas

- There is **no build step**. Edit `.js` directly, run directly.
- The `chat()` function in `utils.js` is the **only** point of LLM contact — all inference goes through it. It requires a `config` param (a resolved `Config` object) for model/server/api_key — never reads module-level constants. Returns `{ message, usage }` where `usage` is `{ prompt_tokens, completion_tokens, total_tokens }` or `null`. It accepts an optional `fetch` (injected by `Goblin` via its `fetch` constructor option, defaulting to `globalThis.fetch`) so tests can mock API responses without a server.
- **Context overflow recovery.** When the API rejects a request with `exceed_context_size_error`, `postOpenAI` throws `ContextOverflowError` (in `utils.js`). `Goblin.crank()` catches it, pops the trailing tool message(s) plus the assistant `tool_calls` message that issued them, pushes a system nudge to use the `prune` or `compact` tool, and re-crank()s itself with the working messages. If there's nothing to drop, the error is rethrown.
- `fetchContextWindow(config)` in `utils.js` calls llama-server's `GET /props` to get the runtime context window (`n_ctx`). Returns `-1` if unavailable, which disables the context warning feature.
- `Goblin.crank()` mutates the `history` array in place (appends messages). `query()` wraps this for the common single-prompt case.
- **Tool result serialization.** In `crank()`, non-image tool results become the TOOL message's `content` as: the raw string if the tool returned a string, otherwise `JSON.stringify(result)`. Skills' simulated `read` messages use the raw string shape too, so the `read` tool returns a plain string for text files.
- **Context warning.** `Goblin.crank()` lazily fetches the context window via `fetchContextWindow()`. If `prompt_tokens / contextWindow >= 0.7` on any turn, a one-time system message is injected into the working messages (not `history`) nudging the LLM to use the `prune` tool. Disabled when `contextWindow` is `-1`. `crank` also accepts an `oncontextwarning(pct)` callback fired once at the same moment; `makeProgressLogging` provides one that prints a warn line.
- `fork()` increments `forkDepth` — sub-agents one level deep, and so on.
- **`shell_command.check()` polarity is inverted.** It returns `true` when a command is **not** safe to run without confirmation (i.e. should be blocked). Don't read the name as "is this allowed".
- **Interjection.** `Goblin.crank` accepts an `onInterjection: () => string` option, checked after the first chat and before each subsequent chat (via the `checkInterjection(pending)` helper inside `crank`; `pending` is the assistant message not yet recorded). A non-empty return records the pending message + the interjection as a USER message in the working messages (they are not persisted to history), and the caller runs a fresh chat round (via the shared `runChat()` helper) before continuing the loop. The REPL captures lines typed mid-crank via readline `line` events (listener attached only during the crank), appends multiple lines into one interjection, and feeds them through `REPLContext.setInterject()`.
- **Incremental session saving.** `Goblin.crank` accepts an `onmessage: (message) => void` option fired after each push to the working history (system prompt, assistant tool-call messages, tool results, final result). `REPLContext` wires it to a fire-and-forget `this.save()` with error logging, so the session persists mid-crank; the end-of-turn `context.save()` in the `repl()` loop remains as a safety net.
- `shell_command.js` has a large allowlist for readonly mode. Commands with shell metacharacters (`|`, `;`, `&`, `${`) or redirection force confirmation even when individual parts are allowed. Prefix (transparent) commands — `timeout`, `time`, `nice`, `nohup`, `xargs` — are unwrapped via the `PREFIX_COMMANDS` registry to their innermost command before the allowlist/find-action checks, so a wrapper can't mask a dangerous command (e.g. `timeout 10 find . -delete`). Add a new transparent wrapper there (one `extract` entry) — not in the allowlist.
