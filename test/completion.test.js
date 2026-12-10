import test from "node:test";
import assert from "node:assert/strict";
import { Command } from "commander";

import {
  bashScript,
  completeLine,
  fishScript,
  zshScript,
} from "../src/completion.js";

/**
 * @returns {Command}
 */
function makeProgram() {
  const program = new Command("mg");
  program.option("--model <name>", "Use a named model preset");
  program.option("--readonly", "Refuse to write");
  program.command("chat").option("--session <name>").option("--clear");
  program.command("sessions").command("delete <name>");
  program.command("hidden-thing", { hidden: true });
  return program;
}

const providers = {
  options: {
    session: async () => ["alpha", "beta"],
    model: () => ["gpt", "llama"],
  },
  args: {
    "sessions delete": async () => ["alpha", "beta"],
  },
};

test("completes top-level subcommand names", async () => {
  const program = makeProgram();
  assert.deepEqual(await completeLine(program, "ch", providers), ["chat"]);
  // Hidden commands are not offered
  assert.deepEqual(await completeLine(program, "", providers), [
    "chat",
    "sessions",
    "--model",
    "--readonly",
  ]);
});

test("completes global option flags", async () => {
  const program = makeProgram();
  assert.deepEqual(await completeLine(program, "--m", providers), ["--model"]);
  assert.deepEqual(await completeLine(program, "chat -", providers), [
    "--session",
    "--clear",
    "--model",
    "--readonly",
  ]);
});

test("walks into subcommands", async () => {
  const program = makeProgram();
  assert.deepEqual(await completeLine(program, "sessions d", providers), [
    "delete",
  ]);
});

test("completes option values from providers", async () => {
  const program = makeProgram();
  assert.deepEqual(await completeLine(program, "chat --session ", providers), [
    "alpha",
    "beta",
  ]);
  assert.deepEqual(await completeLine(program, "chat --session a", providers), [
    "alpha",
  ]);
  assert.deepEqual(await completeLine(program, "--model l", providers), [
    "llama",
  ]);
  // Boolean option consumes no value: next token is a fresh flag/command
  assert.deepEqual(await completeLine(program, "chat --clear -", providers), [
    "--session",
    "--clear",
    "--model",
    "--readonly",
  ]);
});

test("completes positional arguments from providers", async () => {
  const program = makeProgram();
  // Flags are also valid at argument positions
  assert.deepEqual(await completeLine(program, "sessions delete ", providers), [
    "--model",
    "--readonly",
    "alpha",
    "beta",
  ]);
  assert.deepEqual(
    await completeLine(program, "sessions delete b", providers),
    ["beta"],
  );
});

test("handles global options before subcommands", async () => {
  const program = makeProgram();
  assert.deepEqual(await completeLine(program, "--readonly ch", providers), [
    "chat",
  ]);
  assert.deepEqual(
    await completeLine(program, "--model gpt chat --s", providers),
    ["--session"],
  );
});

test("bash script references the program and __complete", () => {
  const program = makeProgram();
  const script = bashScript(program);
  assert.match(script, /complete -o default -F _mg_complete mg/);
  assert.match(script, /mg __complete --/);
});

test("zsh script starts with the compdef header", () => {
  const script = zshScript(makeProgram());
  assert.equal(script.split("\n")[0], "#compdef mg");
  assert.match(script, /_describe/);
});

test("fish script registers a completion", () => {
  const script = fishScript(makeProgram());
  assert.match(script, /complete -c mg -k/);
  assert.match(script, /function __mg_complete/);
});
