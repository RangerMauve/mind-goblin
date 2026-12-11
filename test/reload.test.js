import { test } from "node:test";
import { strict as assert } from "node:assert";
import { Tools } from "../src/tools.js";
import { Goblin } from "../src/index.js";
import { Context } from "../src/context.js";
import { buildWebGoblin, startWebServer } from "../src/web/server.js";
import reloadTool from "../src/tools/reload.js";

/** @import { Config } from "../src/utils.js" */
/** @import { Message } from "../src/index.js" */

/** @returns {Config} */
function makeConfig() {
  return {
    model: "test",
    server: "http://127.0.0.1:1/v1/",
    api_key: "test",
  };
}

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
 * Build a mock fetch that scripts one response per chat call.
 * @param {(Response | (() => Response))[]} responses
 * @returns {typeof globalThis.fetch}
 */
function makeFetchMock(responses) {
  let call = 0;
  return async () => {
    const r = responses[call++];
    return typeof r === "function" ? r() : r;
  };
}

test("web goblin includes the reload tool", async () => {
  const goblin = await buildWebGoblin({
    config: makeConfig(),
    agentsMd: false,
    skills: null,
    fetch: makeFetchMock([]),
  });
  assert.ok(goblin.tools.names.includes("reload"));
});

test("standard tool set does NOT include reload (web-only)", async () => {
  const tools = await Tools.default();
  assert.ok(!tools.names.includes("reload"));
});

test("reload throws when the goblin has no reload hook", () => {
  const goblin = new Goblin({});
  const ctx = new Context(goblin, null);
  assert.throws(() => reloadTool({}, ctx), /only available in the web server/);
});

test("reload invokes the hook and reports scheduled", () => {
  let called = 0;
  /** @type {Goblin & { reload?: () => void }} */
  const goblin = new Goblin({});
  goblin.reload = () => {
    called++;
  };
  const ctx = new Context(goblin, null);
  /** @type {{status: string}} */
  const result = reloadTool({}, ctx);
  assert.equal(called, 1);
  assert.equal(result.status, "scheduled");
});

test("web server performs a graceful restart after a reload call", async (t) => {
  const realExit = process.exit;
  /** @type {number | null} */
  let exitCode = null;
  /** @type {(code?: number) => void} */
  const fakeExit = (code) => {
    exitCode = code ?? null;
  };
  process.exit = /** @type {any} */ (fakeExit);
  t.after(() => {
    process.exit = realExit;
  });

  const s = await startWebServer({
    port: 0,
    host: "127.0.0.1",
    goblinOptions: {
      config: makeConfig(),
      agentsMd: false,
      skills: null,
      fetch: makeFetchMock([
        toolCallResponse("reload", {}),
        doneResponse("restarting"),
      ]),
    },
  });
  t.after(() => {
    s.server.close();
    s.server.closeAllConnections?.();
  });

  const r = await fetch(`http://127.0.0.1:${s.port}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "reload" }] }),
  });
  assert.equal(r.status, 200);
  const lines = (await r.text()).trim().split("\n");
  const done = JSON.parse(/** @type {string} */ (lines.at(-1)));
  const messages = /** @type {Message[]} */ (done.messages);
  assert.equal(messages.at(-1)?.content, "restarting");

  // The graceful shutdown fires on response finish; poll briefly for it.
  for (let i = 0; i < 50 && exitCode === null; i++) {
    await new Promise((res) => setTimeout(res, 10));
  }
  assert.equal(exitCode, 0);
});
