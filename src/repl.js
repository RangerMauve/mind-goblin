import readline from "node:readline/promises";
import { emitKeypressEvents } from "node:readline";
import { stdin as input, stdout as output } from "node:process";

import { Goblin, USER } from "./index.js";
import { sessionFolder } from "./utils.js";
import { makeCancelSignalResource } from "./cancel.js";
import { makeConfirm } from "./confirm.js";
import { Sessions } from "./sessions.js";
import { makeCompleter } from "./completer.js";
import { Commands } from "./commands.js";
import { Skills } from "./skills.js";
import { makeProgressLogging } from "./progress-logging.js";
import { DEFAULT_POLICY } from "./policy.js";
import { playBell } from "./ansi.js";
import { Logger } from "./logger.js";
import { Context } from "./context.js";

/** @import { Message } from "./index.js" */
/** @import { Policy } from "./policy.js" */
/** @import { Session } from "./sessions.js" */
/** @import { CancelResource } from "./cancel.js" */
/** @import { Config } from "./utils.js" */

/**
 * @typedef {Config & {
 *   config: Config,
 *   debug?: boolean,
 *   showThinking?: boolean,
 *   session?: string,
 *   clear?: boolean,
 *   thinkingHistory?: boolean,
 *   allowAll?: boolean,
 * }} ReplOptions
 */

export class REPLContext extends Context {
  /** @type {Logger} */
  #logger;

  /** @type {Skills} */
  #skills;

  /** @type {ReturnType<typeof makeProgressLogging> & {listenForCancel?: () => CancelResource?; onmessage?: (message: Message) => void}} */
  #crankOptions;

  /** @type {Policy} */
  #policy;

  /** @type {{fn: ((prompt: string) => Promise<void>) | null}} */
  #confirmRef = { fn: null };

  /** @type {(() => string) | null} */
  #interject = null;

  /**
   * @param {Goblin} goblin
   * @param {import("./sessions.js").Session} session
   * @param {object} [options]
   * @param {Logger} [options.logger]
   * @param {boolean} [options.showThinking]
   * @param {boolean} [options.allowLocal]
   * @param {boolean} [options.allowAll]
   * @param {(() => CancelResource?)} [options.listenForCancel]
   * @param {Skills} [options.skills] Discovered skills index
   */
  constructor(goblin, session, options = {}) {
    super(goblin, session);
    const {
      logger = new Logger(),
      showThinking,
      allowLocal = false,
      allowAll = false,
      listenForCancel,
      skills = new Skills(),
    } = options;
    this.#logger = logger;
    this.#skills = skills;
    this.#policy = {
      ...DEFAULT_POLICY,
      allowLocal,
      allowAll,
      showThinking: !!showThinking,
    };
    this.#crankOptions = {
      ...makeProgressLogging({
        confirm: (prompt) => {
          if (!this.#confirmRef.fn) throw new Error("confirm not yet set");
          return this.#confirmRef.fn(prompt);
        },
        policy: this.#policy,
        logger,
      }),
      onmessage: () =>
        this.save().catch((e) => this.logger.warn(`Save failed: ${e.message}`)),
      ...(listenForCancel && { listenForCancel }),
    };
  }

  get logger() {
    return this.#logger;
  }

  /** @returns {Skills} */
  get skills() {
    return this.#skills;
  }

  /** The live policy object, mutable via /set. @returns {Policy} */
  get policy() {
    return this.#policy;
  }

  get history() {
    const items = this.messages.filter(({ role }) => role === USER);
    const history = [];
    for (const { content } of items) {
      if (typeof content === "string") history.push(content);
    }
    // Make most recent messages first
    history.reverse();

    return history;
  }

  /**
   * Set the interactive confirmation function. Must be called before crank.
   * @param {(prompt: string) => Promise<void>} confirm
   */
  setConfirm(confirm) {
    this.#confirmRef.fn = confirm;
  }

  /**
   * Set the callback that supplies user interjections, checked after each
   * model response. Return an empty string for none.
   * @param {() => string} interject
   */
  setInterject(interject) {
    this.#interject = interject;
  }

  /**
   * Run a full agentic turn: crank the goblin, log the response, play bell.
   * @param {AbortSignal} [signal] Fallback cancellation signal
   */
  async crank(signal) {
    const response = await super.crank(signal, {
      ...this.#crankOptions,
      ...(this.#interject && { onInterjection: this.#interject }),
    });
    this.#logger.assistant(/** @type {string} */ (response?.content));
    playBell();
    return response;
  }
}

/**
 * @param {ReplOptions} options
 */
export async function repl(options) {
  const {
    showThinking,
    session,
    clear,
    allowLocal,
    allowAll,
    config,
    ...goblinOpts
  } = options;
  const sessions = new Sessions(sessionFolder);
  const commands = await Commands.default();
  const skills = await Skills.default();

  const goblin = await Goblin.fromOptions({ ...goblinOpts, config, skills });

  const context = new REPLContext(goblin, sessions.make(session), {
    showThinking,
    allowLocal,
    allowAll,
    listenForCancel: () => makeCancelSignalResource(input),
    skills,
  });
  if (session && !clear) {
    await context.load();
  }

  const completer = makeCompleter(commands, context);

  const rl = readline.createInterface({
    input,
    output,
    history: context.history,
    completer,
  });
  emitKeypressEvents(input);

  rl.once("close", () => process.exit(0));

  context.setConfirm(makeConfirm(rl, input));

  // Captures lines typed mid-crank as interjections. The listener is
  // attached only during the crank so the prompt line is never swallowed.
  // Multiple lines are appended into a single interjection.
  /** @type {string} */
  let interjection = "";
  /** @param {string} line */
  const onLine = (line) => {
    if (line.trim()) interjection += (interjection ? "\n" : "") + line;
  };
  context.setInterject(() => {
    const v = interjection;
    interjection = "";
    if (v) context.logger.info("Reading interjection");
    return v;
  });

  while (true) {
    try {
      // Get any unread interjection or prompt the user for input.
      let content = "";
      if (!interjection) {
        content = await rl.question("> ");
      } else {
        context.logger.info("Reading interjection");
        content = interjection;
        interjection = "";
      }
      // Run command if it's seen
      if (commands.has(content)) {
        using cancel = makeCancelSignalResource(input);
        await commands.run(content, context, cancel.signal);
      } else if (content.trimStart().startsWith("/")) {
        context.logger.warn(`Unknown command: ${content.trim()}. Try /help`);
      } else {
        // Add user message to history
        if (content.trim()) context.messages.push({ role: USER, content });
        // Listen for interjections
        rl.on("line", onLine);
        try {
          await context.crank();
        } finally {
          rl.removeListener("line", onLine);
        }
      }
    } catch (e) {
      console.error(e.stack);
    }
    await context.save();
  }
}
