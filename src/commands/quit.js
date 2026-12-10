/** @import {REPLContext} from "../repl.js" */

export const name = "/quit";
export const description = "Save the session and exit.";

/**
 * Save the session, then terminate the process.
 * @param {string} _line
 * @param {REPLContext} context
 */
export default async function quit(_line, context) {
  await context.save();
  process.exit(0);
}
