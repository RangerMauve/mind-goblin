import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  makeCommands,
  makeGoblin,
  makeRecordingContext,
  makeTempDir,
} from "./helpers.js";
import { REPLContext } from "../src/repl.js";
import { Sessions } from "../src/sessions.js";
import { Logger } from "../src/logger.js";

/**
 * Run a /set line against a recording context.
 * @param {import("node:test").TestContext} t
 * @param {string} line
 */
async function runSet(t, line) {
  const { context, logged } = makeRecordingContext(t);
  const commands = await makeCommands("set");
  await commands.run(`/set${line ? " " + line : ""}`, context);
  return { context, logged, output: logged.join("\n") };
}

/**
 * Like runSet, but with a goblin carrying the full standard toolset.
 * @param {import("node:test").TestContext} t
 */
async function makeFullSetContext(t) {
  const dir = await makeTempDir(t);
  const goblin = await makeGoblin();
  /** @type {string[]} */
  const logged = [];
  const logger = new Logger({
    log: (msg) => logged.push(msg),
    useColors: false,
  });
  const context = new REPLContext(goblin, new Sessions(dir).make(), { logger });
  const commands = await makeCommands("set");
  /** @param {string} line */
  const run = (line) => commands.run(`/set${line ? " " + line : ""}`, context);
  return { context, logged, run };
}

test("/set with no args lists the settable params", async (t) => {
  const { output } = await runSet(t, "");
  for (const key of [
    "allowLocal",
    "allowAll",
    "showThinking",
    "readonly",
    "model",
    "temperature",
    "top_p",
    "top_k",
    "max_tokens",
    "seed",
    "maxIterations",
    "debug",
  ]) {
    assert.ok(output.includes(key), `listing should mention ${key}`);
  }
});

test("/set <key> with no value shows the current value", async (t) => {
  const { output } = await runSet(t, "allowLocal");
  assert.match(output, /allowLocal = false/);
});

test("/set allowAll true flips the live policy", async (t) => {
  const { context, output } = await runSet(t, "allowAll true");
  assert.equal(context.policy.allowAll, true);
  assert.match(output, /Set allowAll = true/);
});

test("/set rejects invalid booleans", async (t) => {
  const { context, output } = await runSet(t, "allowAll maybe");
  assert.match(output, /Expected true or false/);
  assert.equal(context.policy.allowAll, false);
});

test("/set rejects invalid numbers", async (t) => {
  const { output } = await runSet(t, "temperature abc");
  assert.match(output, /Expected a number/);
});

test("/set sets sampling params on the goblin config", async (t) => {
  const { context, output } = await runSet(t, "temperature 0.5");
  assert.equal(context.goblin.config.temperature, 0.5);
  assert.match(output, /Set temperature = 0.5/);
  // restore the shared conf
  delete context.goblin.config.temperature;
});

test("/set model applies the preset like --model", async (t) => {
  const { context, output } = await withTestModels(t, async () => {
    return runSet(t, "model test-preset");
  });
  assert.equal(context.goblin.config.model, "preset-model");
  assert.match(output, /Set model = test-preset/);
});

test("/set model warns on an unknown preset", async (t) => {
  const { output } = await withTestModels(t, () => runSet(t, "model nope"));
  assert.match(output, /Unknown model "nope"/);
});

test("/set model completion lists the config presets", async (t) => {
  await withTestModels(t, async () => {
    const { context } = makeRecordingContext(t);
    const { complete } = await import("../src/commands/set.js");
    assert.deepEqual(await complete("model ", context), [
      "default",
      "test-preset",
    ]);
    assert.deepEqual(await complete("model t", context), ["test-preset"]);
  });
});

/**
 * Temporarily add a test preset to conf.models, run fn, restore afterwards.
 * @param {import("node:test").TestContext} t
 * @param {() => Promise<any>} fn
 */
async function withTestModels(t, fn) {
  const { conf } = await import("../src/utils.js");
  const original = conf.models;
  conf.models = {
    default: { model: "qwen3.5:4b" },
    "test-preset": { model: "preset-model" },
  };
  t.after(() => {
    conf.models = original;
  });
  return fn();
}

test("/set enables readonly and strips write tools", async (t) => {
  const { context, run, logged } = await makeFullSetContext(t);
  await run("readonly true");
  assert.equal(context.goblin.readonly, true);
  const names = context.goblin.tools
    .genDescriptions()
    .map((d) => d.function.name);
  assert.ok(names.includes("read"));
  assert.ok(!names.includes("write_file"));
  assert.match(logged.join("\n"), /Set readonly = true/);
});

test("/set refuses to disable readonly", async (t) => {
  const { context, run, logged } = await makeFullSetContext(t);
  await run("readonly true");
  await run("readonly false");
  assert.match(logged.join("\n"), /only be enabled/);
  assert.equal(context.goblin.readonly, true);
});

test("/set warns about unknown params", async (t) => {
  const { output } = await runSet(t, "bogus 1");
  assert.match(output, /Unknown param/);
});

test("/set completion suggests keys with a trailing space", async (t) => {
  const { context } = makeRecordingContext(t);
  const commands = await makeCommands("set");
  assert.ok(commands.has("/set"), "command is registered");
  const { complete } = await import("../src/commands/set.js");
  assert.ok((await complete("", context)).includes("allowLocal "));
  assert.ok((await complete("allow", context)).includes("allowAll "));
  assert.deepEqual(await complete("readonly ", context), ["true", "false"]);
});
