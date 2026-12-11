import { Tools } from "./tools.js";
import {
  chat,
  conf,
  ContextOverflowError,
  fetchContextWindow,
  loadAgentsMd,
  loadMemory,
} from "./utils.js";
import { Context } from "./context.js";

/** @import {FunctionCall} from './tools.js' */
/** @import {CancelResource} from './cancel.js' */
/** @import {Config} from './utils.js' */
/** @import {Skills} from './skills.js' */

/** @typedef {{type: 'text', text: string} | {type: 'image_url', image_url: {url: string, detail?: string}}} ContentPart */
/** @typedef {{role: 'user', content: string | ContentPart[]}} UserMessage */
/** @typedef {{role: 'system', content: string}} SystemMessage */
/** @typedef {{role: 'assistant', content: string, reasoning_content?: string, tool_calls?: FunctionCall[]}} AssistantMessage */
/** @typedef {{role: 'tool', content: string, name: string, tool_call_id?: string}} ToolMessage */

/**
 * @typedef {SystemMessage|UserMessage|AssistantMessage|ToolMessage} Message
 */

const DEFAULT_SYSTEM = `You are Mind Goblin.
An evil stooge that will do anything its master wants.
You are talking to your master who is named ${process.env.USER}.
Give the user a quick heads up on what you'll be using the tools for before doing the tool calls.
Only use tools if you really need to. Otherwise respond directly.
You are currently in the ${process.cwd()} folder.
Be concise and direct in your responses. Respond without unnecessary explanation.
Respond with one or two sentences at a time.
`;

export const SYSTEM = "system";
export const USER = "user";
export const ASSISTANT = "assistant";
export const TOOL = "tool";

/**
 * Asserts that a message's content is a plain string (not a ContentPart array).
 * @param {Message} message
 * @returns {string} The string content
 */
export function checkIsTextContent(message) {
  if (typeof message.content !== "string") {
    throw new Error(`Expected text content, got ${typeof message.content}`);
  }
  return message.content;
}

export class Goblin {
  /** @type {number} */
  #contextWindow = -1;
  /** @type {boolean} */
  #pruneWarned = false;

  /**
   * Construct a Goblin with the standard tool set.
   * Args are spread directly into the constructor, so any new constructor
   * option is automatically available here without extra plumbing.
   * @param {object} args Constructor options
   */
  static async fromOptions({ ...args }) {
    const tools = await Tools.default();
    return new Goblin({ tools, ...args });
  }

  /**
   *
   * @param {object} options
   * @param {Tools} [options.tools]
   * @param {number} [options.maxIterations] Maximum number of rounds before giving up on a task. Set to -1 to go on forever.
   * @param {boolean} [options.debug] Whether to output debug text to the console during tool calls
   * @param {number} [options.forkDepth]
   * @param {boolean} [options.thinkingHistory]
   * @param {boolean} [options.readonly] When true, write and edit tools are stripped.
   * @param {boolean} [options.agentsMd] When true (default), load AGENTS.md into the system prompt.
   * @param {string | null} [options.memoryFile] Path to the persistent memory file. Pass null (default) to disable.
   * @param {Skills | null} [options.skills] Discovered skills index, listed in the system prompt. Pass null (default) to disable.
   * @param {string | null} [options.extraSystemPrompt] Additional text appended to the system prompt. Pass null (default) to disable.
   * @param {Config} [options.config] Resolved model config for API calls. Defaults to the global conf.
   * @param {typeof globalThis.fetch | null} [options.fetch] Fetch implementation for API calls. Defaults to globalThis.fetch.
   */
  constructor({
    tools = new Tools(),
    maxIterations = -1,
    debug = false,
    forkDepth = 0,
    thinkingHistory = true,
    readonly = false,
    agentsMd = true,
    memoryFile = null,
    skills = null,
    extraSystemPrompt = null,
    config = conf,
    fetch = null,
  }) {
    if (readonly) {
      tools = tools.readonly();
    }

    this.tools = tools;

    this.maxIterations = maxIterations;
    this.debug = debug;
    this.forkDepth = forkDepth;
    this.thinkingHistory = thinkingHistory;
    this.readonly = readonly;
    this.agentsMd = agentsMd;
    this.memoryFile = memoryFile;
    this.skills = skills;
    this.extraSystemPrompt = extraSystemPrompt;
    /** @type {Config} */
    this.config = config;
    /** @type {typeof globalThis.fetch} */
    this.fetch = fetch ?? globalThis.fetch;
  }

  /**
   * Fork a sub-goblin with a limited set of tools
   * @param {object} options
   * @param {string[]} [options.tools] Names of tools that should be passed down
   * @param {number} [options.maxIterations]
   * @param {boolean} [options.readonly] Override readonly for the sub-agent
   * @param {boolean} [options.agentsMd] Override agentsMd for the sub-agent
   * @param {string | null} [options.memoryFile] Override memoryFile for the sub-agent
   * @param {Skills | null} [options.skills] Override skills for the sub-agent
   * @param {string | null} [options.extraSystemPrompt] Override extra system prompt for the sub-agent
   * @param {Config} [options.config] Override config for the sub-agent
   * @param {typeof globalThis.fetch | null} [options.fetch] Override fetch for the sub-agent
   */
  fork({
    tools,
    maxIterations = this.maxIterations,
    readonly,
    agentsMd,
    memoryFile,
    skills,
    extraSystemPrompt,
    config,
    fetch,
  }) {
    const subTools = tools ? this.tools.subset(tools) : this.tools;

    return new Goblin({
      debug: this.debug,
      forkDepth: this.forkDepth + 1,
      tools: subTools,
      maxIterations,
      readonly: readonly ?? this.readonly,
      agentsMd: agentsMd ?? this.agentsMd,
      memoryFile: memoryFile ?? this.memoryFile,
      skills: skills ?? this.skills,
      extraSystemPrompt: extraSystemPrompt ?? this.extraSystemPrompt,
      config: config ?? this.config,
      fetch: fetch ?? this.fetch,
    });
  }

  /**
   * Build the full system prompt content.
   * @returns {Promise<string>}
   */
  async makeSystemPrompt() {
    const agentsMd = this.agentsMd ? await loadAgentsMd() : "";
    let memorySection = "";
    if (this.memoryFile) {
      const memory = await loadMemory(this.memoryFile);
      const instructions = this.readonly
        ? `Your memory file is at ${this.memoryFile}. You can read it but cannot modify it in this session.`
        : `Your memory file is at ${this.memoryFile}.\nUse the write_file or edit_file tools to update it when you need to remember instructions or preferences across sessions.\nKeep it minimal — only store things genuinely useful in future conversations accross projects. For project specific notes use AGENTS.md or a changelog. Use a markdown bullet list.`;
      memorySection = `
## Memory
${instructions}

### Current memory:
${memory.trim() || "(empty)"}
`;
    }
    let skillsSection = "";
    if (this.skills) {
      const list = this.skills.list();
      if (list.length > 0) {
        const rows = list.map((s) => `- ${s.name} — ${s.description}`);
        skillsSection = `
## Available Skills
Skills are instruction packs for specific tasks. Load one with the skill tool when the task matches its description, and unload it with the unskill tool when you are done with it.
${rows.join("\n")}
`;
      }
    }
    return (
      DEFAULT_SYSTEM +
      agentsMd +
      skillsSection +
      memorySection +
      (this.extraSystemPrompt ?? "")
    );
  }

  /**
   * Send a prompt to the agent and get a response. This triggers an agentic loop which can do tool calls.
   * @param {Message[]} history Conversation history. Have the user query be the last item, intermediate history items will be added in.
   * @param {object} [options]
   * @param {import("./context.js").Context} [options.context] Session context passed to tools
   * @param {(message: string) => void|Promise<void>} [options.onprogress] Optional callback for progress on the task
   * @param {(message: Message) => void|Promise<void>} [options.onmessage] Optional callback fired after each message is pushed to the history
   * @param {(name:string, args: object) => void|Promise<void>} [options.onbeforetool] Optional callback before each tool call. Throw to cancel the tool.
   * @param {(message: string) => void|Promise<void>} [options.onthinking] Optional callback for intermediate thinking steps
   * @param {(pct: number) => void|Promise<void>} [options.oncontextwarning] Optional callback fired once when context usage exceeds the warning threshold
   * @param {() => string} [options.onInterjection] Optional callback checked after the first chat and before each subsequent chat; returning a non-empty string appends it as a user message and runs a fresh chat round before continuing the loop
   * @param {() => CancelResource?} [options.listenForCancel] Optional function to listen on canellation during inference
   * @param {AbortSignal} [options.signal] Fallback signal if listenForCancel is not provided
   * @returns {Promise<Message>} The final assistant message
   */
  async crank(
    history,
    {
      context,
      onprogress,
      onmessage,
      onbeforetool,
      onthinking,
      oncontextwarning,
      onInterjection,
      listenForCancel = () => null,
      signal,
    } = {},
  ) {
    const ctx = context ?? new Context(this, null);
    const messages = this.thinkingHistory ? history : history.slice();

    // Add in system prompt if it isn't set
    if (!messages[0] || messages[0].role !== SYSTEM) {
      /** @type {Message} */
      const system = {
        role: SYSTEM,
        content: await this.makeSystemPrompt(),
      };
      messages.unshift(system);
      if (onmessage) onmessage(system);
    }

    const tools = this.tools.genDescriptions();

    if (this.#contextWindow === -1) {
      this.#contextWindow = await fetchContextWindow(this.config);
    }

    try {
      /** Run a chat round, returning the assistant message. */
      const runChat = async () => {
        using cancel = listenForCancel();
        const { message, usage } = await chat({
          messages,
          tools,
          signal: cancel?.signal ?? signal,
          config: this.config,
          fetch: this.fetch,
        });
        if (this.debug) console.log(message);
        this.#checkUsage(usage, messages, oncontextwarning);
        return message;
      };

      let result = await runChat();

      if (result.reasoning_content && onthinking) {
        await onthinking(result.reasoning_content);
      }

      let iteration = 0;

      /** @param {Message} message */
      const addMessage = (message) => {
        messages.push(message);
        if (onmessage) onmessage(message);
      };

      /**
       * Check for a user interjection after a chat round. If one arrived,
       * record the pending assistant message and the interjection as a user
       * message. The caller runs a fresh chat round when this returns true.
       * @param {Message | null} pending Assistant message not yet in messages
       * @returns {boolean} true if an interjection was recorded
       */
      const checkInterjection = (pending) => {
        const interjection = onInterjection?.();
        if (!interjection) return false;
        if (pending) addMessage(pending);
        addMessage({ role: USER, content: interjection });
        return true;
      };

      // Check after the first chat, before any tools run.
      if (checkInterjection(result)) {
        result = await runChat();
      }

      while (result.tool_calls?.length) {
        if (this.maxIterations >= 0 && iteration > this.maxIterations) {
          throw new Error(
            `Reached max iterations at ${iteration}. Try again with more subagents or a more simple approach`,
          );
        }
        if (iteration && result.reasoning_content && onthinking) {
          await onthinking(result.reasoning_content);
        }

        iteration += 1;

        if (onprogress) {
          const { content } = result;
          const trimmed = content.trim();
          if (trimmed) await onprogress(trimmed);
        }
        addMessage(result);
        for (const call of result.tool_calls) {
          using cancel = listenForCancel();
          try {
            const { name, arguments: rawArgs } = call.function;
            const args = JSON.parse(rawArgs);
            if (onbeforetool) {
              // Check if it should be invoked
              await onbeforetool(name, args);
            }
            const toolContent = await this.tools.call(
              name,
              args,
              ctx,
              cancel?.signal ?? signal,
            );
            cancel?.signal?.throwIfAborted();
            if (toolContent.image) {
              addMessage({
                role: TOOL,
                content: `Image file: ${args.path} (${toolContent.image.mime})`,
                name,
                tool_call_id: call.id,
              });
              /** @type {ContentPart[]} */
              const parts = [
                {
                  type: "image_url",
                  image_url: {
                    url: `data:${toolContent.image.mime};base64,${toolContent.image.data}`,
                  },
                },
              ];
              addMessage({ role: USER, content: parts });
            } else {
              addMessage({
                role: TOOL,
                // Strings pass through raw (matching the skill load shape);
                // everything else is JSON-serialized.
                content:
                  typeof toolContent === "string"
                    ? toolContent
                    : JSON.stringify(toolContent),
                name,
                tool_call_id: call.id,
              });
            }
          } catch (e) {
            let message = e.message;
            if (e.cause) message += "\nCause: " + e.cause.message;
            addMessage({
              role: TOOL,
              content: `Unable to call tool ${call.function.name}: ${message}`,
              name: call.function.name,
              tool_call_id: call.id,
            });
          }
        }

        // Check before the next chat round; the round runs either way,
        // now with the interjection (if any) in the messages.
        checkInterjection(null);
        result = await runChat();
      }

      history.push(result);
      if (onmessage) onmessage(result);

      return result;
    } catch (e) {
      if (!(e instanceof ContextOverflowError)) throw e;
      // The request exceeded the model's context window. Drop the tool
      // call(s) that caused it and let the model try again.
      let removed = 0;
      while (messages.at(-1)?.role === TOOL) {
        messages.pop();
        removed++;
      }
      const last = messages.at(-1);
      if (last?.role === ASSISTANT && last.tool_calls?.length) {
        messages.pop();
        removed++;
      }
      if (!removed) throw e;
      messages.push({
        role: USER,
        content:
          "The previous tool call(s) were dropped because the conversation exceeded the model's context window. Use the prune or compact tool to make room, then continue the task.",
      });
      /** @type {Message} */
      const result = await this.crank(messages, {
        context,
        onprogress,
        onmessage,
        onbeforetool,
        onthinking,
        oncontextwarning,
        listenForCancel,
        signal,
      });
      // The recursive crank pushed the result into `messages`; only mirror
      // it into the original history if that's a different array.
      if (messages !== history) {
        history.push(result);
        if (onmessage) onmessage(result);
      }
      return result;
    }
  }

  /**
   * Inject a one-time context usage warning if prompt tokens exceed 70% of the context window.
   * @param {import("./utils.js").Usage | null} usage
   * @param {Message[]} messages
   * @param {((pct: number) => void|Promise<void>) | undefined} oncontextwarning
   */
  #checkUsage(usage, messages, oncontextwarning) {
    if (!usage || this.#contextWindow <= 0 || this.#pruneWarned) return;
    const pct = usage.prompt_tokens / this.#contextWindow;
    if (pct >= 0.7) {
      const rounded = Math.ceil((pct * 100) / 5) * 5;
      messages.push({
        role: USER,
        content: `[Context: ${rounded}% used. Use the prune tool to remove messages you no longer need.]`,
      });
      this.#pruneWarned = true;
      void oncontextwarning?.(rounded);
    }
  }

  /**
   * Send a prompt to the agent and get a response. This triggers an agentic loop which can do tool calls.
   * @param {string} prompt
   * @param {object} [options]
   * @param {import("./context.js").Context} [options.context] Session context passed to tools
   * @param {(message: string) => void} [options.onprogress] Optional callback for progress on the task
   * @param {(name:string, args: object) => Promise<void>} [options.onbeforetool] Optional callback before each tool call. Throw to cancel the tool.
   * @param {(message: string) => void} [options.onthinking] Optional callback for intermediate thinking steps
   * @param {() => string} [options.onInterjection] Optional callback checked after each model response
   * @param {() => CancelResource?} [options.listenForCancel] Optional function to listen on cancellation during inference
   * @param {AbortSignal} [options.signal] Cancellation signal
   * @returns {Promise<string>}
   */
  async query(prompt, options = {}) {
    /** @type {Message[]} */
    const messages = [{ role: USER, content: prompt }];

    await this.crank(messages, options);
    // @ts-expect-error Trust me, it will have at least one item
    return messages.at(-1).content;
  }
}
