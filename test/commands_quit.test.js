import { test } from "node:test";
import { strict as assert } from "node:assert";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { makeCommands } from "./helpers.js";

const pexecFile = promisify(execFile);

test("quit command: saves the session and exits", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mg-quit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  /** @param {string} f */
  const src = (f) => fileURLToPath(new URL(`../src/${f}`, import.meta.url));
  const script = `
    import { REPLContext } from ${JSON.stringify(src("repl.js"))};
    import { Goblin } from ${JSON.stringify(src("index.js"))};
    import { Sessions } from ${JSON.stringify(src("sessions.js"))};
    import { Commands } from ${JSON.stringify(src("commands.js"))};

    const commands = new Commands();
    await commands.load("quit");
    const sessions = new Sessions(${JSON.stringify(dir)});
    const context = new REPLContext(new Goblin({}), sessions.make());
    context.messages.push({ role: "user", content: "hi" });
    await commands.run("/quit", context);
    console.log("REACHED");
  `;
  const { stdout } = await pexecFile(process.execPath, [
    "--input-type=module",
    "-e",
    script,
  ]);
  assert.ok(!stdout.includes("REACHED"), "code after run() should not execute");

  const slug = process.cwd().replaceAll("/", "__") + "__default.session.json";
  const saved = JSON.parse(await readFile(join(dir, slug), "utf8"));
  assert.deepEqual(saved, [{ role: "user", content: "hi" }]);
});

test("quit command: is registered under /quit", async () => {
  const commands = await makeCommands("quit");
  assert.equal(commands.has("/quit"), true);
});
