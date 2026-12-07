import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";

/** @import {REPLContext} from "../repl.js" */
/** @import {Message} from "../index.js" */

export const name = "/pull-session";
export const description =
  "Replace the conversation history with a saved session. " +
  "Usage: /pull-session <session> [folder] or /pull-session [folder] <session>";

/**
 * A token that looks like a filesystem path (matches the completer's file-path
 * trigger). Session names are bare slugs, so this disambiguates folder vs. session.
 * @param {string} token
 * @returns {boolean}
 */
function isFolderPath(token) {
  return (
    token.startsWith("/") ||
    token.startsWith("./") ||
    token.startsWith("../") ||
    token.startsWith("~")
  );
}

/**
 * Resolve a folder argument to an absolute path (expanding a leading ~/).
 * @param {string} [folder]
 * @returns {string}
 */
function resolveFolder(folder) {
  if (!folder) return process.cwd();
  const expanded =
    folder === "~" || folder.startsWith("~/")
      ? os.homedir() + folder.slice(1)
      : folder;
  return path.resolve(expanded);
}

/**
 * List subdirectories under the directory a partial folder token points at,
 * returning completion strings with a trailing slash.
 * @param {string} typed Partial folder path the user has typed
 * @returns {Promise<string[]>}
 */
async function listDirs(typed) {
  const isFolder = typed.endsWith("/") || typed === "~";
  const lastSlash = typed.lastIndexOf("/");
  const base = isFolder
    ? ""
    : (lastSlash >= 0 ? typed.slice(lastSlash + 1) : typed).toLowerCase();

  let dir;
  if (typed.startsWith("~")) {
    const sub = isFolder ? typed.slice(1) : typed.slice(1, lastSlash + 1);
    dir = os.homedir() + sub;
  } else {
    const dirPart = isFolder
      ? typed
      : lastSlash >= 0
        ? typed.slice(0, lastSlash + 1)
        : ".";
    dir = path.resolve(dirPart);
  }

  const prefix = isFolder ? typed : typed.slice(0, -base.length);

  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && e.name.toLowerCase().startsWith(base))
      .map((e) => prefix + e.name + "/");
  } catch {
    return [];
  }
}

/**
 * @param {string} line
 * @param {REPLContext} context
 */
export default async function pullSession(line, context) {
  if (!context.session) {
    context.logger.warn("No session attached to this context.");
    return;
  }

  /** @type {string | null} */
  let session = null;
  /** @type {string | null} */
  let folder = null;
  for (const token of line.trim().split(/\s+/)) {
    if (!token) continue;
    if (isFolderPath(token) && folder === null) folder = token;
    else if (session === null) session = token;
  }

  if (!session) {
    context.logger.warn(
      "Usage: /pull-session <session> [folder] or /pull-session [folder] <session>",
    );
    return;
  }

  const folderPath = resolveFolder(folder ?? undefined);
  /** @type {Message[]} */
  const messages = await context.session.loadFrom(folderPath, session);
  if (messages.length === 0) {
    context.logger.warn(`No session "${session}" found in ${folderPath}`);
    return;
  }

  context.replaceMessages(messages);
  await context.save();
  context.logger.info(
    `Pulled ${messages.length} message(s) from "${session}" in ${folderPath}`,
  );
}

/**
 * @param {string} prefix Text typed after the command name
 * @param {REPLContext} context
 * @returns {Promise<string[]>}
 */
export async function complete(prefix, context) {
  if (!context.session) return [];

  const hasSpace = /\s/.test(prefix);

  if (!hasSpace) {
    // Position 0: folder if the token looks like a path, otherwise a session name.
    if (isFolderPath(prefix.trimStart())) {
      return listDirs(prefix.trimStart());
    }
    return (await context.session.siblingsFrom(process.cwd())).filter((n) =>
      n.startsWith(prefix),
    );
  }

  // Position 1: inspect the committed first token to decide what to complete.
  const tokens = prefix.split(/\s+/);
  const first = tokens[0];
  const typed = prefix.slice(prefix.indexOf(" ") + 1);

  if (isFolderPath(first)) {
    // First arg is a folder → complete session names scoped to it.
    return (await context.session.siblingsFrom(resolveFolder(first)))
      .filter((n) => n.startsWith(typed))
      .map((n) => `${first} ${n}`);
  }

  // First arg is a session → complete the folder path.
  return (await listDirs(typed)).map((d) => `${first} ${d}`);
}
