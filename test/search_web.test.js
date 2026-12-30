import { afterEach, beforeEach, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import searchWeb, {
  name,
  parameters,
  parseResults,
  readonly,
} from "../src/tools/search_web.js";

const FIXTURE = readFileSync(
  join(import.meta.dirname, "fixtures", "ddg-search.html"),
  "utf8",
);

/**
 * Replace the global fetch with a stub.
 * @param {typeof globalThis.fetch} stub
 */
function mockFetch(stub) {
  globalThis.fetch = stub;
}

/**
 * Build a real Response with the given status and body.
 * @param {object} opts
 * @param {number} [opts.status]
 * @param {string} [opts.body]
 */
function makeResponse({ status = 200, body = "" }) {
  return new Response(body, { status });
}

/** @type {typeof globalThis.fetch} */
let originalFetch;
/** @type {string | undefined} */
let originalRateLimit;
beforeEach(() => {
  originalFetch = globalThis.fetch;
  originalRateLimit = process.env.MIND_GOBLIN_SEARCH_RATE_LIMIT;
  // Kill the inter-search rate limit so tests don't sleep 30s each.
  process.env.MIND_GOBLIN_SEARCH_RATE_LIMIT = "0";
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalRateLimit === undefined) {
    delete process.env.MIND_GOBLIN_SEARCH_RATE_LIMIT;
  } else {
    process.env.MIND_GOBLIN_SEARCH_RATE_LIMIT = originalRateLimit;
  }
});

test("search_web tool metadata is correct", () => {
  assert.equal(name, "search_web");
  assert.equal(readonly, true);
  assert.deepEqual(parameters.required, ["query"]);
});

test("search_web parses the DuckDuckGo result fixture", async () => {
  mockFetch(async () => makeResponse({ body: FIXTURE }));
  const result = await searchWeb({ query: "cats" });
  assert.ok("results" in result);
  assert.equal(result.results.length, 10);
  const first = result.results[0];
  assert.equal(first.title, "Cat - Wikipedia");
  assert.equal(first.url, "https://en.wikipedia.org/wiki/Cat");
  assert.ok(first.abstract.startsWith("The cat (Felis catus)"));
});

test("search_web honours the num option", async () => {
  mockFetch(async () => makeResponse({ body: FIXTURE }));
  const result = await searchWeb({ query: "cats", num: 3 });
  assert.ok("results" in result);
  assert.equal(result.results.length, 3);
});

test("parseResults caps results at num", async () => {
  // @ts-expect-error domino's types declare module 'domino', not the scoped package name
  const domino = await import("@mixmark-io/domino");
  const doc = domino.createDocument(FIXTURE, true);
  const all = parseResults(doc, 10);
  assert.equal(all.length, 10);
  const few = parseResults(doc, 2);
  assert.equal(few.length, 2);
  assert.equal(few[0].title, all[0].title);
});

test("parseResults unwraps DuckDuckGo redirect URLs", async () => {
  // @ts-expect-error domino's types declare module 'domino', not the scoped package name
  const domino = await import("@mixmark-io/domino");
  const html =
    '<html><body><div class="links_main"><div class="result__title">' +
    '<a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpage&rut=abc">Example</a>' +
    '</div><div class="result__snippet">An example page</div></div></body></html>';
  const doc = domino.createDocument(html, true);
  const results = parseResults(doc, 10);
  assert.equal(results.length, 1);
  assert.equal(results[0].url, "https://example.com/page");
});

test("search_web reports the bot challenge page as an error", async () => {
  const challenge =
    '<html><body><div class="anomaly-modal"><form id="challenge-form"></form></div></body></html>';
  mockFetch(async () => makeResponse({ body: challenge }));
  await assert.rejects(() => searchWeb({ query: "cats" }), /bot challenge/);
});

test("search_web reports non-200 responses as an error", async () => {
  mockFetch(async () => makeResponse({ status: 503, body: "" }));
  await assert.rejects(() => searchWeb({ query: "cats" }), /503/);
});

test("search_web retries network errors and succeeds", async () => {
  let calls = 0;
  mockFetch(async () => {
    calls++;
    if (calls < 3) throw new Error("fetch failed");
    return makeResponse({ body: FIXTURE });
  });
  const result = await searchWeb({ query: "cats" });
  assert.equal(calls, 3);
  assert.ok("results" in result);
  assert.equal(result.results.length, 10);
});

test("search_web retries 429 responses and succeeds", async () => {
  let calls = 0;
  mockFetch(async () => {
    calls++;
    if (calls === 1) return makeResponse({ status: 429, body: "" });
    return makeResponse({ body: FIXTURE });
  });
  const result = await searchWeb({ query: "cats" });
  assert.equal(calls, 2);
  assert.equal(result.results.length, 10);
});

test("search_web clamps num to at least 1", async () => {
  mockFetch(async () => makeResponse({ body: FIXTURE }));
  const result = await searchWeb({ query: "cats", num: 0 });
  assert.equal(result.results.length, 1);
});

test("search_web gives up after 3 retries on network errors", async () => {
  let calls = 0;
  mockFetch(async () => {
    calls++;
    throw new Error("fetch failed");
  });
  await assert.rejects(
    () => searchWeb({ query: "cats" }),
    (/** @type {Error & {cause?: Error}} */ err) => {
      assert.match(err.message, /after 4 attempts/);
      assert.match(err.cause?.message ?? "", /fetch failed/);
      return true;
    },
  );
  assert.equal(calls, 4);
});

test("search_web does not retry an aborted request", async () => {
  let calls = 0;
  const ac = new AbortController();
  ac.abort();
  mockFetch(async () => {
    calls++;
    throw new Error("fetch failed");
  });
  await assert.rejects(
    () => searchWeb({ query: "cats" }, undefined, ac.signal),
    /cancelled/,
  );
  assert.equal(calls, 1);
});

test("a failed search does not poison searches queued behind it", async () => {
  /** @type {string[]} */
  const queries = [];
  mockFetch(async (url, opts) => {
    queries.push(String(new URLSearchParams(String(opts?.body)).get("q")));
    if (queries.length <= 4) throw new Error("fetch failed");
    return makeResponse({ body: FIXTURE });
  });
  const failing = searchWeb({ query: "cats" });
  const queued = searchWeb({ query: "dogs" });
  await assert.rejects(failing, /after 4 attempts/);
  const result = await queued;
  assert.deepEqual(queries, ["cats", "cats", "cats", "cats", "dogs"]);
  assert.equal(result.results.length, 10);
});
