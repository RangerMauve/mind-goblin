/** @import {REPLContext} from "../repl.js" */

export const name = "/set";
export const description = "Show or change live session parameters";

/**
 * @typedef {object} Param
 * @property {string} type - display type, also used for completion
 * @property {string} description
 * @property {(value: string) => any} parse
 * @property {(context: REPLContext) => any} get
 * @property {(context: REPLContext, value: any) => void} set
 * @property {(context: REPLContext) => string[] | Promise<string[]>} [complete] - dynamic value candidates for tab completion
 */

/**
 * List the model preset names on the live config, like the --model flag.
 * @param {REPLContext} context
 * @returns {string[]}
 */
function completeModels(context) {
  return Object.keys(context.goblin.config.models ?? {});
}

/**
 * Resolve a preset from the live config's models record, like resolveModel().
 * @param {REPLContext} context
 * @param {string} name
 */
function applyModel(context, name) {
  const models = context.goblin.config.models ?? {};
  const preset = models[name];
  if (!preset) {
    const available = Object.keys(models).join(", ") || "(none)";
    throw new Error(`Unknown model "${name}". Available models: ${available}`);
  }
  context.goblin.config = { ...context.goblin.config, ...preset };
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function parseBool(value) {
  const v = value.toLowerCase();
  if (["true", "1", "yes", "on"].includes(v)) return true;
  if (["false", "0", "no", "off"].includes(v)) return false;
  throw new Error(`Expected true or false, got "${value}"`);
}

/**
 * @param {string} value
 * @returns {number}
 */
function parseNum(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Expected a number, got "${value}"`);
  return n;
}

/**
 * The settable parameters. get/set run against the live REPL context.
 * @type {Record<string, Param>}
 */
const SETTABLE = {
  allowLocal: {
    type: "boolean",
    description: "auto-approve writes/edits within cwd",
    parse: parseBool,
    get: (context) => context.policy.allowLocal,
    set: (context, value) => {
      context.policy.allowLocal = value;
    },
  },
  allowAll: {
    type: "boolean",
    description: "skip all confirmation prompts",
    parse: parseBool,
    get: (context) => context.policy.allowAll,
    set: (context, value) => {
      context.policy.allowAll = value;
    },
  },
  showThinking: {
    type: "boolean",
    description: "log the model's thinking tokens",
    parse: parseBool,
    get: (context) => context.policy.showThinking,
    set: (context, value) => {
      context.policy.showThinking = value;
    },
  },
  readonly: {
    type: "boolean",
    description: "strip write/edit tools (one-way: can only be enabled)",
    parse: parseBool,
    get: (context) => context.goblin.readonly,
    set: (context, value) => {
      if (!value) {
        throw new Error(
          "readonly can only be enabled during a session, not disabled",
        );
      }
      context.goblin.readonly = true;
      context.goblin.tools = context.goblin.tools.readonly();
    },
  },
  model: {
    type: "string",
    description: "model preset name (like --model)",
    parse: (value) => value,
    get: (context) => context.goblin.config.model,
    set: (context, value) => {
      // Same semantics as --model: swap in the resolved preset config.
      applyModel(context, value);
    },
    complete: completeModels,
  },
  temperature: {
    type: "number",
    description: "sampling temperature",
    parse: parseNum,
    get: (context) => context.goblin.config.temperature,
    set: (context, value) => {
      context.goblin.config.temperature = value;
    },
  },
  top_p: {
    type: "number",
    description: "nucleus sampling threshold",
    parse: parseNum,
    get: (context) => context.goblin.config.top_p,
    set: (context, value) => {
      context.goblin.config.top_p = value;
    },
  },
  top_k: {
    type: "number",
    description: "top-k sampling candidates (Ollama)",
    parse: parseNum,
    get: (context) => context.goblin.config.top_k,
    set: (context, value) => {
      context.goblin.config.top_k = value;
    },
  },
  max_tokens: {
    type: "number",
    description: "max tokens to generate",
    parse: parseNum,
    get: (context) => context.goblin.config.max_tokens,
    set: (context, value) => {
      context.goblin.config.max_tokens = value;
    },
  },
  seed: {
    type: "number",
    description: "seed for reproducible sampling",
    parse: parseNum,
    get: (context) => context.goblin.config.seed,
    set: (context, value) => {
      context.goblin.config.seed = value;
    },
  },
  maxIterations: {
    type: "number",
    description: "max agentic rounds per turn (-1 for no limit)",
    parse: parseNum,
    get: (context) => context.goblin.maxIterations,
    set: (context, value) => {
      context.goblin.maxIterations = value;
    },
  },
  debug: {
    type: "boolean",
    description: "print debug info during tool calls",
    parse: parseBool,
    get: (context) => context.goblin.debug,
    set: (context, value) => {
      context.goblin.debug = value;
    },
  },
};

/**
 * @param {string} line
 * @param {REPLContext} context
 */
export default async function set(line, context) {
  const [key, ...rest] = line.trim().split(/\s+/);
  const value = rest.join(" ").trim();
  if (!key) {
    context.logger.info("Settable parameters:");
    for (const [name, param] of Object.entries(SETTABLE)) {
      context.logger.quiet(
        `  ${name} = ${param.get(context)} (${param.type}) — ${param.description}`,
      );
    }
    return;
  }
  const param = SETTABLE[key];
  if (!param) {
    context.logger.warn(
      `Unknown param: ${key}. Try /set with no arguments to list params.`,
    );
    return;
  }
  if (!value) {
    context.logger.info(
      `${key} = ${param.get(context)} (${param.type}) — ${param.description}`,
    );
    return;
  }
  try {
    const parsed = param.parse(value);
    param.set(context, parsed);
    context.logger.info(`Set ${key} = ${parsed}`);
  } catch (e) {
    context.logger.warn(/** @type {Error} */ (e).message);
  }
}

/**
 * @param {string} prefix
 * @param {REPLContext} context
 * @returns {Promise<string[]>}
 */
export async function complete(prefix, context) {
  const parts = prefix.split(/\s+/);
  if (parts.length <= 1) {
    const start = parts[0] ?? "";
    // Trailing space so the next tab lands on the value.
    return Object.keys(SETTABLE)
      .filter((key) => key.startsWith(start))
      .map((key) => key + " ");
  }
  const param = SETTABLE[parts[0]];
  if (!param) return [];
  const valueStart = parts.slice(1).join(" ");
  if (param.complete) {
    return (await param.complete(context)).filter((v) =>
      v.startsWith(valueStart),
    );
  }
  if (param.type !== "boolean") return [];
  return ["true", "false"].filter((v) => v.startsWith(valueStart));
}
