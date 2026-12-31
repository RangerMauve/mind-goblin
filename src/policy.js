/**
 * Live policy flags, re-read at every tool call so /set can flip them
 * mid-session. Callers may pass their own mutable object.
 * @typedef {object} Policy
 * @property {boolean} allowLocal - auto-approve writes/edits within cwd; still confirm for paths outside.
 * @property {boolean} allowAll - skip all confirmations, allowing any tool and any path.
 * @property {boolean} showThinking - also log thinking tokens.
 */

/** Default policy; spread to build a full one from partials. */
export const DEFAULT_POLICY = {
  allowLocal: false,
  allowAll: false,
  showThinking: false,
};
