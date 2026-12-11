import { completeSessions } from "../completer.js";

/** @import {REPLContext} from "../repl.js" */

export const name = "/session";
export const description =
  "Switch to a different session (starts fresh if new). Usage: /session [name]";

/**
 * @param {string} prefix
 * @param {REPLContext} context
 */
export const complete = completeSessions;

/**
 * @param {string} line
 * @param {REPLContext} context
 */
export default async function session(line, context) {
  if (!context.session) {
    context.logger.warn("No session attached to this context.");
    return;
  }

  const name = line.trim();
  if (!name) {
    context.logger.info(`Current session: "${context.sessionName}"`);
    const siblings = await context.sessions();
    if (siblings.length) {
      context.logger.info(`Available: ${siblings.join(", ")}`);
    }
    return;
  }

  await context.switchSession(name);
  context.logger.info(
    `Switched to session "${name}" (${context.messages.length} message(s))`,
  );
}
