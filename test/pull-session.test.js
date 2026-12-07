import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ASSISTANT, Goblin, USER } from "../src/index.js";
import { REPLContext } from "../src/repl.js";
import { Sessions } from "../src/sessions.js";
import { Logger } from "../src/logger.js";
import { Commands } from "../src/commands.js";

/** @import {Message} from "../src/index.js" */

const commands = await Commands.default();

/**
 * Build a REPLContext backed by a temp session folder we fully control, so we
 * can pre-create source session files under arbitrary "cwd" slugs.
 * @param {import("node:test").TestContext} t
 */
async function setup(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "pull-session-test-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const sessionFolder = path.join(base, "sessions");
  await fs.mkdir(sessionFolder, { recursive: true });

  const sessions = new Sessions(sessionFolder);
  const session = sessions.make("current");
  /** @type {string[]} */
  const logged = [];
  const logger = new Logger({ log: (m) => logged.push(m), useColors: false });
  const context = new REPLContext(new Goblin({}), session, { logger });
  return { context, session, sessions, sessionFolder, base, logged };
}

/** A fake project directory used as a "source folder". */
const SRC = "/home/mauve/src/other-project";

/** @type {Message[]} */
const SRC_MESSAGES = [
  { role: USER, content: "hi from other project" },
  { role: ASSISTANT, content: "hello" },
];

test("pull from the current folder (no folder arg)", async (t) => {
  const { context, session, sessions } = await setup(t);
  await session.fork("localsession").save(SRC_MESSAGES);

  await commands.run("/pull-session localsession", context);

  assert.deepEqual(context.messages, SRC_MESSAGES);
  // persisted to the current session
  assert.deepEqual(await sessions.load(session.slug), SRC_MESSAGES);
});

test("pull from a different folder, folder after session", async (t) => {
  const { context, sessions } = await setup(t);
  await sessions.save(sessions.slug("mysession", SRC), SRC_MESSAGES);

  await commands.run(`/pull-session mysession ${SRC}`, context);

  assert.deepEqual(context.messages, SRC_MESSAGES);
});

test("pull from a different folder, folder before session", async (t) => {
  const { context, sessions } = await setup(t);
  await sessions.save(sessions.slug("mysession", SRC), SRC_MESSAGES);

  await commands.run(`/pull-session ${SRC} mysession`, context);

  assert.deepEqual(context.messages, SRC_MESSAGES);
});

test("warns when no session name is given", async (t) => {
  const { context, logged } = await setup(t);
  await commands.run("/pull-session ", context);
  assert.match(/** @type {string} */ (logged.at(-1)), /Usage: /);
  assert.equal(context.messages.length, 0);
});

test("warns when the session does not exist", async (t) => {
  const { context, logged } = await setup(t);
  await commands.run(`/pull-session nosuch ${SRC}`, context);
  assert.match(
    /** @type {string} */ (logged.at(-1)),
    /No session "nosuch" found in/,
  );
  assert.equal(context.messages.length, 0);
});

test("completion: session names for the current folder", async (t) => {
  const { context, session } = await setup(t);
  await session.fork("localsession").save(SRC_MESSAGES);

  assert.deepEqual(await commands.complete("/pull-session local", context), [
    "/pull-session localsession",
  ]);
});

test("completion: directory paths for the folder arg", async (t) => {
  const { context, session, base } = await setup(t);
  await session.fork("localsession").save(SRC_MESSAGES);

  // `base` contains the `sessions` subdir.
  assert.deepEqual(
    await commands.complete(`/pull-session localsession ${base}/`, context),
    ["/pull-session localsession " + base + "/sessions/"],
  );
});

test("completion: session names scoped to a folder-first arg", async (t) => {
  const { context, sessions } = await setup(t);
  await sessions.save(sessions.slug("mysession", SRC), SRC_MESSAGES);

  assert.deepEqual(
    await commands.complete(`/pull-session ${SRC} my`, context),
    [`/pull-session ${SRC} mysession`],
  );
});
