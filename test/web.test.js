import { after, before, test } from "node:test";
import { strict as assert } from "node:assert";
import {
  makeGuard,
  startWebServer,
  webSystemPrompt,
} from "../src/web/server.js";
import { Goblin } from "../src/index.js";

/** @import { Message } from "../src/index.js" */
/** @import { Config } from "../src/utils.js" */

let chatCallCount = 0;

/**
 * @param {any} data
 * @param {number} [status]
 * @returns {Response}
 */
function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Build a mock fetch that scripts one response per chat call.
 * @param {(Response | (() => Response))[]} responses
 * @returns {typeof globalThis.fetch}
 */
function makeFetchMock(responses) {
  chatCallCount = 0;
  return async () => {
    const call = chatCallCount++;
    if (call >= responses.length) {
      return jsonResponse({ error: "unexpected extra chat call" }, 500);
    }
    const r = responses[call];
    return typeof r === "function" ? r() : r;
  };
}

/** @returns {Config} */
function makeConfig() {
  return {
    model: "test",
    server: "http://127.0.0.1:1/v1/",
    api_key: "test",
  };
}

/**
 * @param {typeof globalThis.fetch} fetchMock
 * @param {object} [opts] Extra Goblin options
 * @returns {Promise<Goblin>}
 */
async function makeGoblin(fetchMock, opts = {}) {
  return Goblin.fromOptions({
    config: makeConfig(),
    agentsMd: false,
    memoryFile: null,
    skills: null,
    thinkingHistory: true,
    fetch: fetchMock,
    ...opts,
  });
}

/**
 * Read an NDJSON /chat response and split it into streamed message events and
 * the terminal done event.
 * @param {Response} r
 * @returns {Promise<{events: {type: string, message?: Message, messages?: Message[]}[], done: {messages: Message[]}|null}>}
 */
async function readChatStream(r) {
  const text = await r.text();
  /** @type {{type: string, message?: Message, messages?: Message[]}[]} */
  const events = [];
  let done = null;
  for (const line of text.trim().split("\n")) {
    const evt = JSON.parse(line);
    if (evt.type === "done") done = /** @type {{messages: Message[]}} */ (evt);
    else events.push(evt);
  }
  return { events, done };
}

/** @param {string} [content] @returns {Response} */
const doneResponse = (content = "done") =>
  jsonResponse({
    id: "test",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        finish_reason: "stop",
      },
    ],
    usage: null,
  });

/**
 * @param {string} name
 * @param {object} args
 * @returns {Response}
 */
function toolCallResponse(name, args) {
  return jsonResponse({
    id: "test",
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              id: "call_1",
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
        finish_reason: "tool_calls",
      },
    ],
    usage: null,
  });
}

test("makeGuard blocks shell commands that need confirmation", async () => {
  const guard = makeGuard();
  await assert.rejects(
    guard("shell_command", { command: "rm -rf /", summary: "nope" }),
    /blocked/,
  );
  await assert.doesNotReject(
    guard("shell_command", { command: "ls", summary: "list" }),
  );
});

test("makeGuard blocks writes and edits outside cwd", async () => {
  const guard = makeGuard();
  await assert.rejects(guard("write_file", { path: "/etc/evil" }), /blocked/);
  await assert.rejects(guard("edit_file", { path: "/etc/evil" }), /blocked/);
  await assert.doesNotReject(guard("write_file", { path: "./ok.txt" }));
  await assert.doesNotReject(guard("read", { path: "/etc/hostname" }));
});

test("webSystemPrompt mentions the session", () => {
  assert.match(webSystemPrompt(false), /web browser session/i);
  assert.match(webSystemPrompt(true), /read-only/i);
});


/** @type {import("node:http").Server} */
let server;
/** @type {number} */
let port;

before(async () => {
  ({ server, port } = await startWebServer({
    goblin: await makeGoblin(makeFetchMock([doneResponse()])),
    port: 0,
    host: "127.0.0.1",
  }));
});

after(() => {
  server.close();
  server.closeAllConnections();
});

test("serves index.html at /", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /text\/html/);
  assert.match(await r.text(), /mind-goblin/);
});

test("POST /chat returns the full post-crank messages", async (t) => {
  const goblin = await makeGoblin(makeFetchMock([doneResponse("hello back")]), {
    extraSystemPrompt: "web test prompt",
  });
  const s = await startWebServer({ goblin, port: 0, host: "127.0.0.1" });
  t.after(() => {
    s.server.close();
    s.server.closeAllConnections();
  });

  const r = await fetch(`http://127.0.0.1:${s.port}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      messages: [{ role: "user", content: "hello" }],
    }),
  });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /application\/jsonl/);
  const { events, done } = await readChatStream(r);
  assert.ok(done, "expected a terminal done event");
  const messages = done.messages;
  assert.equal(messages[0].role, "system");
  assert.match(/** @type {string} */ (messages[0].content), /web test prompt/);
  assert.equal(messages.at(-1)?.content, "hello back");
  assert.deepEqual(
    messages.filter((m) => m.role === "user"),
    [{ role: "user", content: "hello" }],
  );
  // The streamed events mirror the history: system prompt first, final
  // assistant message last, and at least one event before done.
  assert.ok(events.length >= 2);
  assert.equal(
    events.every((e) => e.type === "message"),
    true,
  );
  assert.equal(events[0].message?.role, "system");
  assert.equal(events.at(-1)?.message?.content, "hello back");
});

test("POST /chat blocks dangerous shell commands", async (t) => {
  const goblin = await makeGoblin(
    makeFetchMock([
      toolCallResponse("shell_command", {
        command: "rm -rf /",
        summary: "nope",
      }),
      doneResponse("I cannot do that"),
    ]),
  );
  const s = await startWebServer({ goblin, port: 0, host: "127.0.0.1" });
  t.after(() => {
    s.server.close();
    s.server.closeAllConnections();
  });

  const r = await fetch(`http://127.0.0.1:${s.port}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      messages: [{ role: "user", content: "delete everything" }],
    }),
  });
  assert.equal(r.status, 200);
  const { done } = await readChatStream(r);
  assert.ok(done);
  const messages = done.messages;
  const toolMsg = messages.find((m) => m.role === "tool");
  assert.ok(toolMsg);
  assert.match(/** @type {string} */ (toolMsg.content), /blocked/);
  assert.equal(messages.at(-1)?.content, "I cannot do that");
});

test("POST /chat blocks writes outside cwd", async (t) => {
  const goblin = await makeGoblin(
    makeFetchMock([
      toolCallResponse("write_file", {
        path: "/etc/mindgoblin-web-test",
        content: "x",
        summary: "nope",
      }),
      doneResponse("refused"),
    ]),
  );
  const s = await startWebServer({ goblin, port: 0, host: "127.0.0.1" });
  t.after(() => {
    s.server.close();
    s.server.closeAllConnections();
  });

  const r = await fetch(`http://127.0.0.1:${s.port}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      messages: [{ role: "user", content: "write to /etc" }],
    }),
  });
  assert.equal(r.status, 200);
  const { done } = await readChatStream(r);
  assert.ok(done);
  const toolMsg = done.messages.find((m) => m.role === "tool");
  assert.match(/** @type {string} */ (toolMsg?.content ?? ""), /blocked/);
});

test("POST /chat rejects a malformed body with 400", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ nope: true }),
  });
  assert.equal(r.status, 400);
});

test("unknown routes 404", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/nope`);
  assert.equal(r.status, 404);
});

test("makeGuard auto-approves the web shell allowlist", async () => {
  const guard = makeGuard();
  await assert.doesNotReject(
    guard("shell_command", { command: "git commit -m x" }),
  );
  await assert.doesNotReject(guard("shell_command", { command: "git add ." }));
  await assert.doesNotReject(guard("shell_command", { command: "git rm foo" }));
  await assert.rejects(
    guard("shell_command", { command: "git push" }),
    /blocked/,
  );
});

test("makeGuard extraShellCommands overrides the web allowlist", async () => {
  const guard = makeGuard({ extraShellCommands: ["git push"] });
  await assert.doesNotReject(guard("shell_command", { command: "git push" }));
  await assert.rejects(
    guard("shell_command", { command: "git commit -m x" }),
    /blocked/,
  );
});

test("GET /apps serves an index listing apps", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/apps`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /text\/html/);
  const text = await r.text();
  assert.match(text, /todo/);
});

test("GET /apps/ serves the same index", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/apps/`);
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.match(text, /todo/);
});

test("GET /apps/todo serves the app (auto-appends .html)", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/apps/todo`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /text\/html/);
  assert.match(await r.text(), /<title>todo<\/title>/);
});

test("GET /apps/todo.html serves the app (exact path)", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/apps/todo.html`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<title>todo<\/title>/);
});

test("GET /apps/nonexistent returns 404", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/apps/nonexistent`);
  assert.equal(r.status, 404);
});

test("GET /lib/ serves shared frontend libraries", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/lib/markdown.js`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /javascript/);
  assert.match(await r.text(), /parseMarkdown/);
});

test("GET /lib/vdom.js serves the vdom library", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/lib/vdom.js`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /export function mount/);
});

test("GET /lib/nope.js returns 404", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/lib/nope.js`);
  assert.equal(r.status, 404);
});

test("GET /lib/../server.js is rejected (traversal)", async () => {
  const { default: http } = await import("node:http");
  const status = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: "/lib/../server.js", method: "GET" },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end();
  });
  assert.notEqual(status, 200);
});

test("GET /apps/../index.html is rejected (traversal)", async () => {
  // fetch() normalizes ".." before sending, so use raw http to test the guard
  const { default: http } = await import("node:http");
  const status = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: "/apps/../index.html", method: "GET" },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end();
  });
  assert.notEqual(status, 200);
});
