#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { program } from "commander";

import { Goblin } from "./index.js";

import speakTool from "./tools/speak.js";
import { conf, resolveModel, sessionFolder } from "./utils.js";
import { Sessions } from "./sessions.js";
import {
  bashScript,
  completeLine,
  fishScript,
  zshScript,
} from "./completion.js";

/** @import {Config} from "./utils.js" */

program
  .name("mind-goblin")
  .description("Your local ai assistant.")
  .option("--debug", "output extra debug info to inspect the train of thought")
  .option("--model <name>", "Use a named model preset from config", "default")
  .option("--readonly", "refuse to use write or edit tools", conf.readonly)
  .option(
    "--allow-local",
    "auto-approve writes and edits to files in the current directory",
    conf.allowLocal,
  )
  .option(
    "--no-agents-md",
    "don't load AGENTS.md into the system prompt",
    conf.agentsMd,
  )
  .option(
    "--allow-all",
    "allow all tools and writes without confirmation (forces --readonly off)",
    conf.allowAll,
  );

program
  .command("transform")
  .description("Transform a file in place")
  .argument("<prompt>", "The task you wish for the assistant to complete")
  .argument("<file>", "the file to refactor")
  .action(
    /**
     * @param {string} prompt The task you wish for the assistant to complete
     * @param {string} file The file to transform
     * @param {object} options Parsed commander options
     */
    async (prompt, file, options) => {
      const opts = buildOptions(options);
      // Read the file up front; error if it doesn't exist.
      let content;
      try {
        content = await fs.readFile(file, "utf8");
      } catch (cause) {
        throw new Error(`Cannot read file "${file}"`, { cause });
      }
      const targetPath = path.resolve(file);

      // Fork a goblin that can only write/edit, so it can't wander off.
      const goblin = await Goblin.fromOptions(opts);
      const writer = goblin.fork({ tools: ["write_file", "edit_file"] });

      // Track whether a write/edit actually happened, and keep edits on-target.
      let toolUsed = false;

      /** @type {(name: string, args: object) => Promise<void>} */
      const onbeforetool = async (name, args) => {
        if (name === "write_file" || name === "edit_file") {
          // @ts-expect-error There should be a path, trust me
          const p = path.resolve(args.path);
          if (p !== targetPath) {
            throw new Error(
              // @ts-expect-error There should be a path, trust me
              `Refusing to modify "${args.path}"; only "${file}" may be changed.`,
            );
          }
        }
        toolUsed = true;
      };

      const instruction = `You are transforming the file "${file}".

Current contents of "${file}":
<${file}>
${content}
</${file}>

Task: ${prompt}

Apply the requested transformation and save the result back to "${file}" using the write_file tool (preferred for a full rewrite) or the edit_file tool (for targeted replacements). Only modify "${file}" — do not touch any other file. After saving, reply with a one-line summary of the changes you made.`;

      const answer = await writer.query(instruction, { onbeforetool });

      if (!toolUsed) {
        throw new Error(
          "The assistant did not use the write/edit tools, so the file was not modified.",
        );
      }

      console.log(answer);
    },
  );

program
  .command("think")
  .description("Think about a query and answer the user")
  .argument("[prompt]", "The task you wish for the assistant to complete")
  .argument("[file]")
  .option("--speak")
  .action(async (prompt, file, options) => {
    const { speak } = options;
    const goblin = await Goblin.fromOptions(buildOptions(options));
    // TODO: Handle file
    const content = prompt || (await collect(process.stdin));
    const answer = await goblin.query(content);
    console.log(answer);
    if (speak) {
      await speakTool({ message: answer });
    }
  });

program
  .command("chat")
  .description("Have a conversation via the TUI")
  .option("--show-thinking", "Output thinking blocks to STDOUT")
  .option("--session <name>", "Resume or start a named session", "default")
  .option("--clear", "Clear the session before starting")
  .option(
    "--no-thinking-history",
    "Don't preserve thinking history. Saves context size at the cost of slower inference",
  )
  .action(async (opts) => {
    const { repl } = await import("./repl.js");
    await repl(buildOptions(opts));
  });

program
  .command("listen")
  .description("Listen for voice commands and respond aloud")
  .option("--session <name>", "Resume or start a named session", "default")
  .option("--clear", "Clear the session before starting")
  .option("--no-speak", "Don't speak responses, only log")
  .option("--show-thinking", "Speak thinking blocks")
  .option(
    "--trigger <phrase>",
    "Phrase that flushes the voice buffer and triggers a response",
    conf.listenTrigger,
  )
  .action(async (opts) => {
    const { listen } = await import("./listen.js");
    await listen(buildOptions(opts));
  });

program
  .command("web [port]")
  .description("Serve the web interface (browser UI)")
  .action(async (port, opts) => {
    const { startWebServer } = await import("./web/server.js");
    await startWebServer({
      port: Number(port) || 6463,
      goblinOptions: buildOptions(opts),
    });
  });

program
  .command("sessions")
  .description("List sessions for the current directory")
  .action(async () => {
    const sessions = new Sessions(sessionFolder);
    const names = await sessions.list();
    if (names.length === 0) {
      console.log("No sessions found.");
      return;
    }
    for (const name of names) {
      console.log(name);
    }
  })
  .command("delete <name>")
  .description("Delete a session for the current directory")
  .action(async (name) => {
    const sessions = new Sessions(sessionFolder);
    const deleted = await sessions.delete(name);
    if (!deleted) {
      console.error(`No session "${name}" found.`);
      process.exitCode = 1;
      return;
    }
    console.log(`Deleted session "${name}".`);
  });

program
  .command("completion <shell>")
  .description("Print a shell completion script (bash, zsh, or fish)")
  .action(
    /** @param {string} shell */
    (shell) => {
      /** @type {Record<string, (p: import("commander").Command) => string>} */
      const scripts = { bash: bashScript, zsh: zshScript, fish: fishScript };
      const script = scripts[shell];
      if (!script) {
        console.error(
          `Unknown shell "${shell}". Use: ${Object.keys(scripts).join(", ")}`,
        );
        process.exitCode = 1;
        return;
      }
      process.stdout.write(script(program));
    },
  );

// Hidden command invoked by the shell completion scripts above.
program.command("__complete [line]", { hidden: true }).action(async (line) => {
  const out = await completeLine(program, line ?? "", completionProviders);
  if (out.length) process.stdout.write(out.join("\n") + "\n");
});

/**
 * Dynamic value providers for completion, keyed by option attribute name
 * and command path respectively.
 * @type {import("./completion.js").CompletionProviders}
 */
const completionProviders = {
  options: {
    session: async () => await new Sessions(sessionFolder).list(),
    model: () => Object.keys(conf.models ?? {}),
  },
  args: {
    "sessions delete": async () => await new Sessions(sessionFolder).list(),
  },
};

await program.parseAsync(process.argv);

/**
 * Merge config defaults, global CLI options, and command-specific options.
 * Resolves the model preset into a config object.
 * @param {object} cmdOpts Command-specific options from the action callback
 * @returns {Config & {config: Config}}
 */
function buildOptions(cmdOpts) {
  const { model, ...progOpts } = program.opts();
  const opts = {
    ...conf,
    ...progOpts,
    ...cmdOpts,
    config: resolveModel(model),
  };
  // allow-all implies full write access: never run readonly when it is set.
  if (opts.allowAll) opts.readonly = false;
  return opts;
}

/**
 * Collect all the data in a stream into a single blob of text.
 * Use this to get all the text out of STDIN
 * @param {AsyncIterable<Buffer>} stream
 * @returns
 */
async function collect(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }

  const combined = Buffer.concat(chunks).toString("utf8");

  return combined;
}
