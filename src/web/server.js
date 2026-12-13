import http from "node:http";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Goblin } from "../index.js";
import { Skills } from "../skills.js";
import { Tools } from "../tools.js";
import { check } from "../tools/shell_command.js";
import { isWithinRoot } from "../progress-logging.js";
import { Context } from "../context.js";

/** @import { Config } from "../utils.js" */

const here = path.dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = path.join(here, "index.html");
const APPS_DIR = path.join(here, "apps");
const LIB_DIR = path.join(here, "lib");

// Extra shell commands the web session may run without confirmation,
// beyond the built-in shell_command allowlist. A web session can't be
// interactively confirmed, so keep this to the minimum the session's
// job needs (the web goblin is expected to modify mind-goblin and
// commit the result).
const WEB_SHELL_ALLOWLIST = [
  "git commit",
  "git add",
  "git rm",
  "git stash",
  "git merge",
  "git checkout",
  "git branch",
  "git pull",
];

/**
 * Build the extra system prompt for a web session.
 * @param {boolean} readonly Whether the goblin runs readonly
 * @returns {string}
 */
export function webSystemPrompt(readonly) {
  return `
## Web Session
You are running in a web browser session. The UI is the static page at ${INDEX_HTML}, served at / by the mind-goblin web server.
- The server is stateless: the browser holds the conversation and sends the full message history with every request.
- Your message content is rendered as markdown by the UI. Format output accordingly: fenced code blocks for code (with a language tag), plus lists, headings, emphasis, links, and images.
- You are only meant to modify mind-goblin itself. ${
    readonly
      ? `The UI file is read-only in this session; you can read ${INDEX_HTML} but not modify it.`
      : `If the user asks to change the interface, edit ${INDEX_HTML} with the write_file or edit_file tools; the user can reload the page to see the change.`
  }
`;
}

/**
 * Build the onbeforetool guard for a web session. Safe operations are
 * auto-approved; anything else is blocked by throwing, which crank records
 * as a tool error the model can react to.
 * @param {{extraShellCommands?: string[]}} [options] Additional shell command allowlist entries, defaulting to WEB_SHELL_ALLOWLIST.
 * @returns {(name: string, args: {command?: string, path?: string, [key: string]: any}) => Promise<void>}
 */
export function makeGuard(
  {
    extraShellCommands = WEB_SHELL_ALLOWLIST,
  } = /** @type {{extraShellCommands?: string[]}} */ ({}),
) {
  const root = process.cwd();
  return async function onbeforetool(name, args) {
    if (
      name === "shell_command" &&
      args.command &&
      check(args.command, extraShellCommands)
    ) {
      throw new Error(
        `blocked: shell command requires confirmation and is not allowed in this session: ${args.command}`,
      );
    }
    if (
      (name === "write_file" || name === "edit_file") &&
      !isWithinRoot(args.path ?? "", root)
    ) {
      throw new Error(
        `blocked: ${name} is only allowed within the working directory (${root})`,
      );
    }
  };
}

/**
 * Read the full request body as a utf8 string.
 * @param {import("node:http").IncomingMessage} req
 * @returns {Promise<string>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Handle a single request.
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 * @param {Goblin} goblin
 * @param {AbortController} ac Abort on client disconnect
 */
async function handle(req, res, goblin, ac) {
  try {
    if (
      req.method === "GET" &&
      (req.url === "/" || req.url === "/index.html")
    ) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(await readFile(INDEX_HTML, "utf8"));
      return;
    }
    if (req.method === "POST" && req.url === "/chat") {
      const body = JSON.parse(await readBody(req));
      if (!Array.isArray(body.messages)) {
        throw Object.assign(new Error("messages must be an array"), {
          status: 400,
        });
      }
      // thinkingHistory is on, so crank mutates this array in place with the
      // full post-crank history (system prompt, tool calls, final response).
      const messages = body.messages;
      res.writeHead(200, { "content-type": "application/jsonl" });
      await goblin.crank(messages, {
        context: new Context(goblin, null),
        signal: ac.signal,
        onbeforetool: makeGuard(),
        onmessage: (m) => {
          if (!res.writableEnded) {
            res.write(JSON.stringify({ type: "message", message: m }) + "\n");
          }
        },
      });
      if (!res.writableEnded) {
        res.write(JSON.stringify({ type: "done", messages }) + "\n");
        res.end();
      }
      return;
    }
    if (req.method === "GET" && req.url?.startsWith("/lib/")) {
      const name = req.url.slice("/lib/".length);
      if (name.includes("..") || name.includes("/")) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end("bad request");
        return;
      }
      try {
        const content = await readFile(path.join(LIB_DIR, name), "utf8");
        res.writeHead(200, {
          "content-type": "text/javascript; charset=utf-8",
        });
        res.end(content);
      } catch {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("not found");
      }
      return;
    }
    if (req.method === "GET" && (req.url === "/apps" || req.url === "/apps/")) {
      const entries = await readdir(APPS_DIR);
      const apps = entries.filter((f) => f.endsWith(".html")).sort();
      const links = apps
        .map(
          (f) =>
            `<li><a href="/apps/${f}">${f.replace(/\.html$/, "")}</a></li>`,
        )
        .join("\n");
      const html = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>apps</title>
<style>
  @import url("agregore://theme/style.css");
  body { max-width: 30rem; margin: 2rem auto; padding: 0 1rem; }
  ul { padding: 0; list-style: none; }
  li { padding: .25rem 0; }
  a { text-decoration: none; }
</style>
<h1>apps</h1>
<ul>
${links}
</ul>`;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    if (req.method === "GET" && req.url?.startsWith("/apps/")) {
      const name = req.url.slice("/apps/".length);
      if (name.includes("..")) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end("bad request");
        return;
      }
      const filePath = path.join(APPS_DIR, name);
      try {
        const content = await readFile(filePath, "utf8");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(content);
      } catch (e) {
        if (e.code === "ENOENT" && !name.endsWith(".html")) {
          try {
            const content = await readFile(filePath + ".html", "utf8");
            res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
            res.end(content);
            return;
          } catch {
            /* fall through to 404 */
          }
        }
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("not found");
      }
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  } catch (e) {
    if (res.writableEnded) return;
    if (res.headersSent) {
      // Streaming already started: signal the error as the terminal line.
      res.end(JSON.stringify({ type: "error", error: e.message }) + "\n");
      return;
    }
    const aborted = e?.name === "AbortError" || ac.signal.aborted;
    res.writeHead(aborted ? 499 : (e.status ?? 500), {
      "content-type": "application/json",
    });
    res.end(JSON.stringify({ error: e.message }));
  }
}

/**
 * Build the default web goblin: the standard tool set plus the web-only
 * `reload` tool, no memory file, and the web session system prompt. `reload`
 * is deliberately not part of `Tools.default()` so it only exists here.
 * @param {Record<string, any>} [goblinOptions] Extra Goblin constructor options.
 * @returns {Promise<Goblin>}
 */
export async function buildWebGoblin(goblinOptions = {}) {
  const tools = await Tools.default();
  await tools.loadTool("reload");
  return Goblin.fromOptions({
    skills: await Skills.default(),
    memoryFile: null,
    thinkingHistory: true,
    extraSystemPrompt: webSystemPrompt(goblinOptions.readonly ?? false),
    ...goblinOptions,
    tools,
  });
}

/**
 * @typedef {object} WebServerOptions
 * @property {Goblin} [goblin] Pre-built goblin (e.g. for tests). When omitted, one is built with the default skills, no memory file, and the web session system prompt.
 * @property {number} [port] Port to listen on. Default 6463 ("MIND" on the dialpad). Pass 0 for an ephemeral port.
 * @property {string} [host] Host to bind. Default 0.0.0.0 (local network).
 * @property {Record<string, any>} [goblinOptions] Extra Goblin constructor options (config, readonly, fetch, ...) used when building the default goblin.
 */

/**
 * Start the web interface server. Serves index.html at / and accepts
 * POST /chat with { messages } to crank a persistent goblin instance,
 * responding with an application/jsonl stream: one
 * `{"type":"message","message":m}` line per message pushed during the crank,
 * terminated by `{"type":"done","messages":[...]}` with the full post-crank
 * history. Crank errors after the stream starts end with
 * `{"type":"error","error":...}`.
 * @param {WebServerOptions} [options]
 * @returns {Promise<{server: import("node:http").Server, port: number}>}
 */
export async function startWebServer(
  {
    goblin,
    port = 6463,
    host = "0.0.0.0",
    goblinOptions = {},
  } = /** @type {WebServerOptions} */ ({}),
) {
  const gb = goblin ?? (await buildWebGoblin(goblinOptions));

  // Reload hook: the `reload` tool sets this; when the response for that
  // request finishes we tear the server down and exit cleanly, so the client
  // still gets the assistant's final message. An external process manager
  // (e.g. a systemd unit with Restart=) brings the server back.
  let restartPending = false;
  const webGoblin = /** @type {Goblin & { reload?: () => void }} */ (gb);
  webGoblin.reload = () => {
    restartPending = true;
  };

  const server = http.createServer((req, res) => {
    const ac = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });
    res.on("finish", () => {
      if (!restartPending) return;
      restartPending = false;
      server.close(() => process.exit(0));
      server.closeAllConnections?.();
    });
    void handle(req, res, gb, ac);
  });

  await /** @type {Promise<void>} */ (
    new Promise((resolve, reject) => {
      /** @param {Error} e @returns {void} */
      const onError = (e) => reject(e);
      server.once("error", onError);
      server.listen(port, host);
      server.once("listening", () => {
        server.removeListener("error", onError);
        resolve();
      });
    })
  );
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("failed to determine server address");
  }
  const actualPort = addr.port;

  return { server, port: actualPort };
}
