/** @import { Context } from "../context.js" */
/** @import { Goblin } from "../index.js" */

export const name = "reload";
export const readonly = false;
export const description =
  "Restart the mind-goblin web server so the latest code takes effect. Use this after committing changes to mind-goblin in a web session. The server shuts down after this response and an external process manager (e.g. systemd) brings it back. This tool only exists in the web server.";

export const parameters = {
  type: "object",
  properties: {
    reason: {
      type: "string",
      description: "Optional note describing why you are reloading.",
    },
  },
  additionalProperties: false,
};

/**
 * Request a graceful restart of the web server.
 *
 * The web server wires a `reload()` hook onto its goblin; calling it
 * schedules a shutdown that fires after the current response is flushed,
 * so the client still receives the assistant's final message. The tool only
 * works when that hook is present (i.e. under the web server) — a sub-agent
 * fork or a non-web goblin has no hook and is rejected.
 * @param {{reason?: string}} _parameters
 * @param {Context} context
 * @returns {{status: string, message: string}}
 */
export default function reload(_parameters, context) {
  const goblin = /** @type {Goblin & { reload?: () => void }} */ (
    context.goblin
  );
  if (typeof goblin.reload !== "function") {
    throw new Error("reload is only available in the web server.");
  }
  goblin.reload();
  return {
    status: "scheduled",
    message:
      "Server is restarting; the latest code will be live on the next request.",
  };
}
