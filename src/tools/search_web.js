export const name = "search_web";
export const readonly = true;

export const description =
  "Search the web. Returns a list of results, each with a title, url and abstract.";

export const parameters = {
  type: "object",
  properties: {
    query: {
      type: "string",
      description: "The search query",
    },
    num: {
      type: "integer",
      minimum: 1,
      description: "Maximum number of results to return (default 10)",
    },
  },
  required: ["query"],
};

const DDG_URL = "https://html.duckduckgo.com/html";

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 200;
const DEFAULT_RATE_LIMIT_MS = 30_000;

/**
 * Minimum delay between searches, in ms. Overridable via
 * MIND_GOBLIN_SEARCH_RATE_LIMIT (also used by tests to avoid sleeping).
 * @returns {number}
 */
function rateLimitMs() {
  const env = Number(process.env.MIND_GOBLIN_SEARCH_RATE_LIMIT);
  return Number.isFinite(env) && env >= 0 ? env : DEFAULT_RATE_LIMIT_MS;
}

/**
 * Sleep for the given number of milliseconds.
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
function sleep(ms, signal) {
  if (signal) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal.addEventListener("abort", onAbort);
      function onAbort() {
        clearTimeout(timer);
        reject(signal?.reason);
      }
    });
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/**
 * @type {Promise<DdgResult[]>|null}
 */
let lastSearch = null;
/** @type {number} */
let lastTime = 0;

/**
 * Wait until at least `limit` ms have passed since the previous search
 * started, then record this search's start time.
 * @param {number} limit
 * @param {AbortSignal} [signal]
 */
async function waitForRateLimit(limit, signal) {
  const wait = Math.max(0, limit - (Date.now() - lastTime));
  if (wait > 0) await sleep(wait, signal);
  lastTime = Date.now();
}

/**
 * @typedef {object} DdgResult
 * @property {string} title
 * @property {string} url
 * @property {string} abstract
 */

/**
 * Resolve a DuckDuckGo result href to its target URL. DDG's HTML results
 * wrap links in a redirect (`//duckduckgo.com/l/?uddg=...`); unwrap those.
 * @param {string} href
 * @returns {string}
 */
function resolveUrl(href) {
  try {
    const url = new URL(href, "https://duckduckgo.com");
    const target = url.searchParams.get("uddg");
    if (target) return target;
  } catch {
    // fall through — return the href as-is
  }
  return href.startsWith("//") ? "https:" + href : href;
}

/**
 * Parse a DuckDuckGo HTML result page into a list of results.
 * @param {any} doc A domino document of the result page
 * @param {number} num Maximum number of results to return
 * @returns {DdgResult[]}
 */
export function parseResults(doc, num) {
  const blocks = doc.querySelectorAll("div.links_main");
  /** @type {DdgResult[]} */
  const results = [];
  for (const block of blocks) {
    const a = block.querySelector(".result__title a");
    if (!a) continue;
    const title = (a.textContent ?? "").trim();
    const url = resolveUrl(a.getAttribute("href") ?? "");
    const abstract = (
      block.querySelector(".result__snippet")?.textContent ?? ""
    ).trim();
    results.push({ title, url, abstract });
    if (results.length >= num) break;
  }
  return results;
}

/**
 * Search the web using DuckDuckGo, mirroring ddgr's first-page request.
 * @param {object} parameters
 * @param {string} parameters.query - The search query
 * @param {number} [parameters.num] - Max results to return (default 10)
 * @param {unknown} [context]
 * @param {AbortSignal} [signal]
 * @returns {Promise<{results: DdgResult[]}>}
 */
export default async function searchWeb({ query, num }, context, signal) {
  const limit = rateLimitMs();
  const count =
    typeof num === "number" && Number.isFinite(num)
      ? Math.max(1, Math.floor(num))
      : 10;
  let ourSearch;
  if (lastSearch) {
    // A failed search must not poison the ones queued behind it.
    ourSearch = lastSearch
      .catch(() => {})
      .then(() => waitForRateLimit(limit, signal))
      .then(() => doSearch(query, count, signal));
    lastSearch = ourSearch;
  } else if (Date.now() - lastTime < limit) {
    lastSearch = ourSearch = waitForRateLimit(limit, signal).then(() =>
      doSearch(query, count, signal),
    );
  } else {
    lastTime = Date.now();
    lastSearch = ourSearch = doSearch(query, count, signal);
  }
  try {
    const results = await ourSearch;

    return { results };
  } finally {
    if (lastSearch === ourSearch) lastSearch = null;
  }
}

/**
 * @param {string} query - The search query
 * @param {number} num - Max results to return (default 10)
 * @param {AbortSignal} [signal]
 * @returns {Promise<DdgResult[]>}
 */
async function doSearch(query, num, signal) {
  const body = new URLSearchParams({
    q: query,
    b: "",
    df: "",
    kf: "-1",
    kh: "1",
    kl: "us-en",
    // Disable safe search
    kp: "-2",
    k1: "-1",
  });

  /** @type {Response | null} */
  let response = null;
  let lastError;
  for (let attempt = 0; ; attempt++) {
    try {
      response = await fetch(DDG_URL, {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Accept-Encoding": "gzip",
          "User-Agent": USER_AGENT,
          DNT: "1",
        },
        body: body.toString(),
      });
      // Rate limiting and server errors are worth retrying.
      if (
        (response.status === 429 || response.status >= 500) &&
        attempt < MAX_RETRIES
      ) {
        lastError = new Error("DuckDuckGo returned HTTP " + response.status);
        response = null;
        await sleep(RETRY_DELAY_MS, signal);
        continue;
      }
      break;
    } catch (e) {
      if (signal?.aborted) {
        throw new Error("Search cancelled", { cause: e });
      }
      lastError = e;
      // Check this before we sleep for next round
      if (attempt >= MAX_RETRIES) {
        break;
      }
      await sleep(RETRY_DELAY_MS, signal);
    }
  }

  if (!response) {
    throw new Error(
      "Failed to reach DuckDuckGo after " + (MAX_RETRIES + 1) + " attempts",
      { cause: lastError },
    );
  }

  if (!response.ok) {
    throw new Error("DuckDuckGo returned HTTP " + response.status);
  }

  const html = await response.text();
  // @ts-expect-error domino's types declare module 'domino', not the scoped package name
  const domino = await import("@mixmark-io/domino");
  const doc = domino.createDocument(html, true);

  if (doc.querySelector("#challenge-form, .anomaly-modal")) {
    throw new Error(
      "DuckDuckGo served a bot challenge. Try again later or from a different network.",
    );
  }

  return parseResults(doc, num);
}
