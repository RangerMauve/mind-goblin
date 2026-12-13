/**
 * A minimal line-based markdown parser for chat output. Produces a flat list
 * of block-level vnodes (see vdom.js) — no DOM, no dependencies, fully
 * testable under node.
 *
 * Supported blocks: fenced code blocks (``` or ~~~, with an optional
 * language), ATX headings (# through ######), horizontal rules (---, ***,
 * ___), flat unordered (-, *, +) and ordered (1.) lists, and paragraphs
 * separated by blank lines (single newlines inside a paragraph are
 * swallowed).
 *
 * Supported inline: `code` spans, **bold**, __bold__, *italic*, _italic_,
 * [text](url) links, and ![alt](url) images. Link text is always literal.
 * Unrecognized markers are left as plain text.
 */

/** @import {VChild, VNode} from "./vdom.js" */

/**
 * Inline tokens, tried in this order at each position: code span, image,
 * link, **bold**, __bold__, *italic*, _italic_. The underscore forms use
 * lookarounds so snake_case identifiers are not treated as emphasis.
 */
const INLINE =
  /(`[^`]+`)|(!\[([^\]]*)\]\(([^()\s]+)\))|(\[([^\]]+)\]\(([^()\s]+)\))|(\*\*[^*]+\*\*)|(?<!\w)__(?!_)([^_]+)__(?!\w)|(\*[^*]+\*)|(?<!\w)_(?!_)([^_]+)_(?!\w)/g;

/**
 * Parse inline markdown in a line of text into a flat list of vdom children.
 * @param {string} text
 * @returns {VChild[]}
 */
export function parseInline(text) {
  /** @type {VChild[]} */
  const out = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const s = /** @type {number} */ (m.index);
    if (s > last) out.push(text.slice(last, s));
    if (m[1]) {
      out.push({ tag: "code", children: [m[1].slice(1, -1)] });
    } else if (m[2]) {
      out.push({
        tag: "img",
        attrs: { src: m[4], alt: m[3] },
        children: [],
      });
    } else if (m[5]) {
      out.push({
        tag: "a",
        attrs: {
          href: m[7],
          target: "_blank",
          rel: "noopener noreferrer",
        },
        children: [m[6]],
      });
    } else if (m[8]) {
      out.push({ tag: "strong", children: [m[8].slice(2, -2)] });
    } else if (m[9]) {
      out.push({ tag: "strong", children: [m[9]] });
    } else if (m[10]) {
      out.push({ tag: "em", children: [m[10].slice(1, -1)] });
    } else {
      out.push({ tag: "em", children: [/** @type {string} */ (m[11])] });
    }
    last = s + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * Parse markdown text into a flat list of block-level vnodes.
 * @param {string} md
 * @returns {VNode[]}
 */
export function parseMarkdown(md) {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  /** @type {VNode[]} */
  const blocks = [];
  /** @type {string[]} */
  let para = [];

  /** @returns {void} */
  const flushPara = () => {
    if (!para.length) return;
    blocks.push({ tag: "p", children: parseInline(para.join(" ")) });
    para = [];
  };

  const n = lines.length;
  let i = 0;
  while (i < n) {
    const line = lines[i];

    // Fenced code block: ``` or ~~~, optionally followed by a language.
    // An unclosed fence runs to the end of the input (agents get cut off
    // mid-fence more often than you'd think).
    const fence = line.match(/^(`{3,}|~{3,})\s*(\S*)/);
    if (fence) {
      flushPara();
      const marker = fence[1][0];
      const minLen = fence[1].length;
      const lang = fence[2];
      /** @type {string[]} */
      const body = [];
      i++;
      while (i < n) {
        const close = lines[i].match(/^(`{3,}|~{3,})\s*$/);
        if (close && close[1][0] === marker && close[1].length >= minLen) {
          i++;
          break;
        }
        body.push(lines[i]);
        i++;
      }
      const code = /** @type {VNode} */ ({
        tag: "code",
        children: [body.join("\n")],
      });
      if (lang) {
        code.attrs = { class: "lang-" + lang.replace(/[^\w-]/g, "") };
      }
      blocks.push({ tag: "pre", children: [code] });
      continue;
    }

    // Horizontal rule: ---, ***, or ___ (3+ of one character, nothing else).
    if (/^\s*([-*_])(\1{2,})\s*$/.test(line)) {
      flushPara();
      blocks.push({ tag: "hr", children: [] });
      i++;
      continue;
    }

    // ATX heading: # through ######, followed by a space.
    const h = line.match(/^(#{1,6})\s+(.+)$/);
    if (h) {
      flushPara();
      blocks.push({ tag: "h" + h[1].length, children: parseInline(h[2]) });
      i++;
      continue;
    }

    // List: consecutive items of one style fold into a single list.
    // Ordered items just need to start with digits and a dot; the numbers
    // are not checked. A style change starts a new list.
    const li = line.match(/^\s*([-*+]|\d+\.)\s+(.*)$/);
    if (li) {
      flushPara();
      const ordered = /\d/.test(/** @type {string} */ (li[1]));
      /** @type {VNode[]} */
      const items = [];
      while (i < n) {
        const m = lines[i].match(/^\s*([-*+]|\d+\.)\s+(.*)$/);
        if (!m || /\d/.test(/** @type {string} */ (m[1])) !== ordered) break;
        items.push({
          tag: "li",
          children: parseInline(/** @type {string} */ (m[2])),
        });
        i++;
      }
      blocks.push({ tag: ordered ? "ol" : "ul", children: items });
      continue;
    }

    // Blank line closes the current paragraph.
    if (!line.trim()) {
      flushPara();
      i++;
      continue;
    }

    para.push(line.trim());
    i++;
  }
  flushPara();
  return blocks;
}
