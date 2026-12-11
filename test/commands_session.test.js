import { test } from "node:test";
import { strict as assert } from "node:assert";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Goblin, USER } from "../src/index.js";
import { Logger } from "../src/logger.js";
import { REPLContext } from "../src/repl.js";
import { Sessions } from "../src/sessions.js";
import { makeCommands, makeRecordingContext } from "./helpers.js";

test("session command: switches to an existing session", async (t) => {
  const commands = await makeCommands("session");
  const dir = await mkdtemp(join(tmpdir(), "mg-session-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dirSlug = process.cwd().replaceAll("/", "__");
  const seeded = [{ role: USER, content: "hello from other" }];
  await writeFile(
    join(dir, `${dirSlug}__other.session.json`),
    JSON.stringify(seeded),
  );

  const goblin = new Goblin({});
  const context = new REPLContext(goblin, new Sessions(dir).make("default"), {
    logger: new Logger({ log: () => {}, useColors: false }),
  });

  await commands.run("/session other", context);

  assert.equal(context.sessionName, "other");
  assert.deepEqual(context.messages, seeded);
});

test("session command: switches to a new session with empty history", async (t) => {
  const commands = await makeCommands("session");
  const { context } = makeRecordingContext(t);
  context.push({ role: USER, content: "some history" });

  await commands.run("/session fresh", context);

  assert.equal(context.sessionName, "fresh");
  assert.deepEqual(context.messages, []);
});

test("session command: saves current history before switching away", async (t) => {
  const commands = await makeCommands("session");
  const { context } = makeRecordingContext(t);
  context.push({ role: USER, content: "work in progress" });

  await commands.run("/session elsewhere", context);
  await commands.run("/session default", context);

  assert.deepEqual(context.messages, [
    { role: USER, content: "work in progress" },
  ]);
});

test("session command: no arg reports current session and siblings", async (t) => {
  const { context, logged } = makeRecordingContext(t);
  const commands = await makeCommands("session");

  await commands.run("/session", context);

  assert.ok(logged.some((m) => m.includes('Current session: "default"')));
  assert.equal(context.sessionName, "default");
});

test("session command: trims whitespace around the name", async (t) => {
  const commands = await makeCommands("session");
  const { context } = makeRecordingContext(t);

  await commands.run("/session   padded  ", context);

  assert.equal(context.sessionName, "padded");
});

test("session command: registered under /session", async () => {
  const commands = await makeCommands("session");
  assert.equal(commands.has("/session"), true);
});

/**
 * Build a context whose session folder already contains the given sessions.
 * @param {import("node:test").TestContext} t
 * @param {string[]} names
 */
async function makeContextWithSessions(t, names) {
  const dir = await mkdtemp(join(tmpdir(), "mg-session-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dirSlug = process.cwd().replaceAll("/", "__");
  for (const name of names) {
    await writeFile(join(dir, `${dirSlug}__${name}.session.json`), "[]");
  }
  const goblin = new Goblin({});
  const session = new Sessions(dir).make("default");
  return new REPLContext(goblin, session);
}

test("session complete: filters sibling names by prefix", async (t) => {
  const commands = await makeCommands("session");
  const context = await makeContextWithSessions(t, ["foo", "foobar", "bar"]);

  const completions = await commands.complete("/session fo", context);
  assert.deepEqual(completions, ["/session foo", "/session foobar"]);
});
