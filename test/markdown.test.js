import { test } from "node:test";
import { strict as assert } from "node:assert";
import { parseInline, parseMarkdown } from "../src/web/lib/markdown.js";

/** @import {VChild, VNode} from "../src/web/lib/vdom.js" */

/** @param {VChild[]} children @returns {VNode} */
const p = (...children) => ({ tag: "p", children });
/** @param {string} text @returns {VNode} */
const code = (text) => ({ tag: "code", children: [text] });
/** @param {string} text @returns {VNode} */
const strong = (text) => ({ tag: "strong", children: [text] });
/** @param {string} text @returns {VNode} */
const em = (text) => ({ tag: "em", children: [text] });
/** @param {string} text @param {string} href @returns {VNode} */
const link = (text, href) => ({
  tag: "a",
  attrs: { href, target: "_blank", rel: "noopener noreferrer" },
  children: [text],
});
/** @param {string} alt @param {string} src @returns {VNode} */
const img = (alt, src) => ({ tag: "img", attrs: { alt, src }, children: [] });
/** @param {VChild[]} children @returns {VNode} */
const li = (...children) => ({ tag: "li", children });
/** @param {VNode} c @returns {VNode} */
const pre = (c) => ({ tag: "pre", children: [c] });

test("plain text is a single paragraph", () => {
  assert.deepEqual(parseMarkdown("hello world"), [p("hello world")]);
});

test("blank lines split paragraphs", () => {
  assert.deepEqual(parseMarkdown("one\n\ntwo"), [p("one"), p("two")]);
});

test("single newlines are swallowed into the paragraph", () => {
  assert.deepEqual(parseMarkdown("one\ntwo"), [p("one two")]);
});

test("multiple blank lines do not create empty paragraphs", () => {
  assert.deepEqual(parseMarkdown("a\n\n\n\nb"), [p("a"), p("b")]);
});

test("headings h1 through h6", () => {
  for (let i = 1; i <= 6; i++) {
    const hashes = "#".repeat(i);
    assert.deepEqual(parseMarkdown(`${hashes} Title`), [
      { tag: "h" + i, children: ["Title"] },
    ]);
  }
});

test("heading requires a space after the hashes", () => {
  assert.deepEqual(parseMarkdown("#hashtag"), [p("#hashtag")]);
});

test("seven hashes is not a heading", () => {
  assert.deepEqual(parseMarkdown("####### nope"), [p("####### nope")]);
});

test("horizontal rules", () => {
  for (const line of ["---", "***", "___", " ---- "]) {
    assert.deepEqual(parseMarkdown(line), [{ tag: "hr", children: [] }]);
  }
});

test("unordered list folds consecutive items", () => {
  assert.deepEqual(parseMarkdown("- a\n- b\n* c"), [
    { tag: "ul", children: [li("a"), li("b"), li("c")] },
  ]);
});

test("ordered list only needs digit and dot, numbers unchecked", () => {
  assert.deepEqual(parseMarkdown("5. first\n1. second"), [
    { tag: "ol", children: [li("first"), li("second")] },
  ]);
});

test("list style change starts a new list", () => {
  assert.deepEqual(parseMarkdown("- a\n1. b"), [
    { tag: "ul", children: [li("a")] },
    { tag: "ol", children: [li("b")] },
  ]);
});

test("list items get inline parsing", () => {
  assert.deepEqual(parseMarkdown("- a **bold** item"), [
    { tag: "ul", children: [li("a ", strong("bold"), " item")] },
  ]);
});

test("text between two lists becomes a paragraph", () => {
  assert.deepEqual(parseMarkdown("- a\n\nmid\n\n1. b"), [
    { tag: "ul", children: [li("a")] },
    p("mid"),
    { tag: "ol", children: [li("b")] },
  ]);
});

test("fenced code block with language", () => {
  assert.deepEqual(parseMarkdown("```js\nconst x = 1;\n```"), [
    pre({
      tag: "code",
      attrs: { class: "lang-js" },
      children: ["const x = 1;"],
    }),
  ]);
});

test("fenced code block without language", () => {
  assert.deepEqual(parseMarkdown("```\nplain\n```"), [pre(code("plain"))]);
});

test("code block content is raw: no inline parsing, newlines kept", () => {
  assert.deepEqual(parseMarkdown("```text\n`not code`\n**not bold**\n```"), [
    pre({
      tag: "code",
      attrs: { class: "lang-text" },
      children: ["`not code`\n**not bold**"],
    }),
  ]);
});

test("tilde fences work too", () => {
  assert.deepEqual(parseMarkdown("~~~\nstuff\n~~~"), [pre(code("stuff"))]);
});

test("unclosed fence runs to the end", () => {
  assert.deepEqual(parseMarkdown("```\nnever closed"), [
    pre(code("never closed")),
  ]);
});

test("fence must be at least as long as the opener to close", () => {
  assert.deepEqual(parseMarkdown("````\n```\ncode\n````"), [
    pre(code("```\ncode")),
  ]);
});

test("fence markers must match to close", () => {
  assert.deepEqual(parseMarkdown("```\n~~~"), [pre(code("~~~"))]);
});

test("paragraph before a fence is flushed", () => {
  assert.deepEqual(parseMarkdown("intro\n```\ncode\n```"), [
    p("intro"),
    pre(code("code")),
  ]);
});

test("inline code span", () => {
  assert.deepEqual(parseInline("run `ls -la` now"), [
    "run ",
    code("ls -la"),
    " now",
  ]);
});

test("unbalanced backtick stays literal", () => {
  assert.deepEqual(parseInline("a `b"), ["a `b"]);
});

test("bold with asterisks and underscores", () => {
  assert.deepEqual(parseInline("**fat** and __fat__"), [
    strong("fat"),
    " and ",
    strong("fat"),
  ]);
});

test("italic with asterisks and underscores", () => {
  assert.deepEqual(parseInline("*slim* and _slim_"), [
    em("slim"),
    " and ",
    em("slim"),
  ]);
});

test("bold wins over italic at the same position", () => {
  assert.deepEqual(parseInline("**a**"), [strong("a")]);
});

test("underscore emphasis does not fire inside words", () => {
  assert.deepEqual(parseInline("snake_case names stay"), [
    "snake_case names stay",
  ]);
});

test("links", () => {
  assert.deepEqual(parseInline("see [the docs](https://x.dev) here"), [
    "see ",
    link("the docs", "https://x.dev"),
    " here",
  ]);
});

test("link text is literal, no inline parsing", () => {
  assert.deepEqual(parseInline("[**bold**](https://x)"), [
    link("**bold**", "https://x"),
  ]);
});

test("images", () => {
  assert.deepEqual(parseInline("![logo](https://x.dev/l.png)"), [
    img("logo", "https://x.dev/l.png"),
  ]);
});

test("empty image alt is allowed, brackets still required", () => {
  assert.deepEqual(parseInline("![](https://x.dev/l.png)"), [
    img("", "https://x.dev/l.png"),
  ]);
  assert.deepEqual(parseInline("!(https://x.dev/l.png)"), [
    "!(https://x.dev/l.png)",
  ]);
});

test("unpaired markers stay literal text", () => {
  assert.deepEqual(parseInline("2 * 3"), ["2 * 3"]);
  assert.deepEqual(parseInline("** 7"), ["** 7"]);
});

test("asterisks pair up across a line, like real markdown", () => {
  assert.deepEqual(parseInline("2 * 3 = 6 ** 7"), ["2 ", em(" 3 = 6 "), "* 7"]);
});

test("mixed inline in one line", () => {
  assert.deepEqual(parseInline("a `c` **b** *i* [l](u)"), [
    "a ",
    code("c"),
    " ",
    strong("b"),
    " ",
    em("i"),
    " ",
    link("l", "u"),
  ]);
});

test("inline parsing inside headings", () => {
  assert.deepEqual(parseMarkdown("## **Bold** heading"), [
    { tag: "h2", children: [strong("Bold"), " heading"] },
  ]);
});

test("paragraphs get inline parsing", () => {
  assert.deepEqual(parseMarkdown("hello **world**"), [
    p("hello ", strong("world")),
  ]);
});

test("crlf input is normalized", () => {
  assert.deepEqual(parseMarkdown("a\r\nb\r\n\r\nc"), [p("a b"), p("c")]);
});

test("empty input produces no blocks", () => {
  assert.deepEqual(parseMarkdown(""), []);
});

test("whitespace-only input produces no blocks", () => {
  assert.deepEqual(parseMarkdown("  \n  \n"), []);
});

test("VChild export type is usable", () => {
  const block = parseMarkdown("**x**")[0];
  const children = /** @type {VChild[]} */ (block.children);
  assert.equal(children.length, 1);
});
