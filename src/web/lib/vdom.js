/**
 * A minimal virtual DOM: plain objects that are mounted into real DOM nodes.
 *
 * {@link mount} is the trust boundary: text goes through createTextNode
 * (never parsed as HTML), tags come from a whitelist, attribute names are
 * limited to a fixed set, and URL attributes are sanitized. A buggy (or
 * malicious) vnode tree therefore cannot inject scripts or event handlers.
 */

/**
 * A text node (a plain string) or an element.
 * @typedef {string | VNode} VChild
 */
/**
 * @typedef {object} VNode
 * @property {string} tag Whitelisted HTML tag name (see TAGS).
 * @property {{class?: string, href?: string, src?: string, alt?: string, rel?: string, target?: string}} [attrs]
 * @property {VChild[]} [children]
 */

/** Tags the parser may emit. */
export const TAGS = new Set([
  "a",
  "code",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "img",
  "li",
  "ol",
  "p",
  "pre",
  "strong",
  "ul",
]);

/** Attribute names allowed on any element. */
const ATTRS = new Set(["alt", "class", "href", "rel", "src", "target"]);

/** Attributes whose value is a URL and must pass sanitizeUrl. */
const URL_ATTRS = new Set(["href", "src"]);

/** URL schemes accepted by {@link sanitizeUrl}. */
const URL_SCHEMES = new Set(["http:", "https:", "mailto:"]);

/**
 * Check a URL from untrusted content. Allows http(s) and mailto URLs plus
 * scheme-less relative URLs. Rejects everything else: javascript:, data:,
 * protocol-relative, and URLs containing whitespace.
 * @param {string} url
 * @returns {string | null} the url if it is safe to set on a DOM attribute,
 * otherwise null
 */
export function sanitizeUrl(url) {
  const u = url.trim();
  if (!u || /\s/.test(u) || u.startsWith("//")) return null;
  const m = u.match(/^[a-z][a-z0-9+.-]*:/i);
  if (m && !URL_SCHEMES.has(m[0].toLowerCase())) return null;
  return u;
}

/**
 * Mount a vnode tree into a new (detached) DOM node.
 * @param {VChild} node
 * @returns {Node}
 */
export function mount(node) {
  if (typeof node === "string") return document.createTextNode(node);
  if (!TAGS.has(node.tag)) {
    throw new TypeError(`vdom: tag not allowed: ${node.tag}`);
  }
  const el = document.createElement(node.tag);
  for (const [k, v] of Object.entries(node.attrs ?? {})) {
    if (!ATTRS.has(k)) {
      throw new TypeError(`vdom: attribute not allowed: ${k}`);
    }
    if (URL_ATTRS.has(k)) {
      const s = sanitizeUrl(v);
      if (!s) continue;
      el.setAttribute(k, s);
    } else {
      el.setAttribute(k, v);
    }
  }
  for (const child of node.children ?? []) el.appendChild(mount(child));
  return el;
}
