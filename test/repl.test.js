import { test } from "node:test";
import { strict as assert } from "node:assert";
import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ASSISTANT, Goblin, TOOL, USER } from "../src/index.js";
import { REPLContext } from "../src/repl.js";
import { Sessions } from "../src/sessions.js";
import { Logger } from "../src/logger.js";

/** @import { Message } from "../src/index.js" */

/** @type {number} */
let chatCallCount;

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

/** @returns {import("../src/utils.js").Config} */
function makeConfig() {
  return {
    model: "test",
    server: "http://127.0.0.1:1/v1/",
    api_key: "test",
  };
}

const toolCallResponse = () =>
  jsonResponse({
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
              function: { name: "calc", arguments: '{"expression":"1+1"}' },
            },
          ],
        },
        finish_reason: "tool_calls",
      },
    ],
    usage: null,
  });

/** @param {string} content */
const doneResponse = (content) => () =>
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
 * Build a REPLContext with a mock-fetched goblin and a real temp session.
 * @param {import("node:test").TestContext} t
 * @param {typeof globalThis.fetch} fetchMock
 * @param {object} [opts]
 * @param {(messages: Message[]) => Promise<void>} [opts.save] Override session.save
 * @returns {Promise<{context: REPLContext, snapshots: Message[][], logged: string[]}>}
 */
async function makeReplContext(t, fetchMock, { save } = {}) {
  const goblin = new Goblin({
    config: makeConfig(),
    agentsMd: false,
    memoryFile: null,
    fetch: fetchMock,
  });
  const dir = join(
    tmpdir(),
    `mind-goblin-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  mkdirSync(dir, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true }));
  const session = new Sessions(dir).make();
  /** @type {Message[][]} */
  const snapshots = [];
  const realSave = session.save.bind(session);
  session.save = (messages) => {
    snapshots.push([...messages]);
    return save ? save(messages) : realSave(messages);
  };
  /** @type {string[]} */
  const logged = [];
  const logger = new Logger({
    log: (msg) => logged.push(msg),
    useColors: false,
  });
  const context = new REPLContext(goblin, session, { logger });
  context.messages.push({ role: USER, content: "what is 1+1" });
  return { context, snapshots, logged };
}

test("repl context saves the session after each history message", async (t) => {
  const { context, snapshots } = await makeReplContext(
    t,
    makeFetchMock([toolCallResponse(), doneResponse("the answer is 2")]),
  );

  await context.crank();
  // let fire-and-forget saves settle
  await new Promise((r) => setImmediate(r));

  assert.equal(snapshots.length, 4);
  // one save per message: system, assistant tool call, tool result, final
  // (the user message was pushed by the caller before the crank)
  assert.equal(snapshots[0].length, 2);
  assert.equal(snapshots[0][0].role, "system");
  assert.equal(snapshots[0][1].role, USER);
  assert.equal(snapshots[1].length, 3);
  assert.equal(snapshots[1][2].role, ASSISTANT);
  assert.equal(snapshots[1][2].tool_calls?.length, 1);
  assert.equal(snapshots[2].length, 4);
  assert.equal(snapshots[2][3].role, TOOL);
  assert.equal(snapshots[3].length, 5);
  assert.equal(snapshots[3][4].role, ASSISTANT);
  assert.equal(snapshots[3][4].content, "the answer is 2");
});

test("repl context logs save failures without interrupting the crank", async (t) => {
  const { context, logged } = await makeReplContext(
    t,
    makeFetchMock([toolCallResponse(), doneResponse("the answer is 2")]),
    {
      save: () => Promise.reject(new Error("disk full")),
    },
  );

  const response = await context.crank();
  await new Promise((r) => setImmediate(r));

  assert.equal(response.content, "the answer is 2");
  assert.ok(
    logged.some((m) => m.includes("Save failed: disk full")),
    `expected a save failure log, got: ${JSON.stringify(logged)}`,
  );
});
