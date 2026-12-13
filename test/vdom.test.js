import { test } from "node:test";
import { strict as assert } from "node:assert";
import { sanitizeUrl, TAGS } from "../src/web/lib/vdom.js";

test("sanitizeUrl allows http and https", () => {
  assert.equal(
    sanitizeUrl("https://example.com/a?b=c"),
    "https://example.com/a?b=c",
  );
  assert.equal(sanitizeUrl("http://example.com"), "http://example.com");
});

test("sanitizeUrl allows mailto", () => {
  assert.equal(sanitizeUrl("mailto:x@example.com"), "mailto:x@example.com");
});

test("sanitizeUrl allows relative urls", () => {
  assert.equal(sanitizeUrl("/apps/todo"), "/apps/todo");
  assert.equal(sanitizeUrl("apps/todo"), "apps/todo");
});

test("sanitizeUrl rejects javascript: case-insensitively", () => {
  assert.equal(sanitizeUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeUrl("JAVASCRIPT:alert(1)"), null);
  assert.equal(sanitizeUrl("JaVaScRiPt:alert(1)"), null);
});

test("sanitizeUrl rejects other schemes", () => {
  assert.equal(sanitizeUrl("data:text/html,x"), null);
  assert.equal(sanitizeUrl("file:///etc/passwd"), null);
  assert.equal(sanitizeUrl("vbscript:x"), null);
});

test("sanitizeUrl rejects protocol-relative urls", () => {
  assert.equal(sanitizeUrl("//evil.example.com"), null);
});

test("sanitizeUrl rejects empty and whitespace urls", () => {
  assert.equal(sanitizeUrl(""), null);
  assert.equal(sanitizeUrl("   "), null);
  assert.equal(sanitizeUrl("https://a b.com"), null);
});

test("TAGS is a set of strings with no script or event handler tags", () => {
  for (const t of TAGS) assert.equal(typeof t, "string");
  assert.ok(!TAGS.has("script"));
  assert.ok(!TAGS.has("iframe"));
  assert.ok(!TAGS.has("style"));
  assert.ok(TAGS.has("p"));
  assert.ok(TAGS.has("pre"));
});
