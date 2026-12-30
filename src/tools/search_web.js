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
      type: "number",
      description: "Maximum number of results to return (default 10)",
    },
  },
  required: ["query"],
};

const DDG_URL = "https://html.duckduckgo.com/html";

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 200;
const SEARCH_RATE_LIMIT = 30_000;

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
let lastTime = 0;

/**
 * @typedef {object} DdgResult
 * @property {string} title
 * @property {string} url
 * @property {string} abstract
 */

/**
 * Parse a DuckDuckGo HTML result page into a list of results.
 * @param {any} domino
 * @param {string} html The raw result page HTML
 * @param {number} num Maximum number of results to return
 * @returns {DdgResult[]}
 */
export function parseResults(domino, html, num) {
  const doc = domino.createDocument(html, true);
  const blocks = doc.querySelectorAll("div.links_main");
  /** @type {DdgResult[]} */
  const results = [];
  for (const block of blocks) {
    const a = block.querySelector(".result__title a");
    if (!a) continue;
    const title = (a.textContent ?? "").trim();
    const url = a.getAttribute("href") ?? "";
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
export default async function searchWeb({ query, num = 10 }, context, signal) {
  let ourSearch;
  if (lastSearch) {
    ourSearch = lastSearch.then(async () => {
      await sleep(SEARCH_RATE_LIMIT, signal);
      lastTime = Date.now();
      return doSearch(query, num, signal);
    });
    lastSearch = ourSearch;
  } else if (Date.now() - lastTime < SEARCH_RATE_LIMIT) {
    lastSearch = ourSearch = sleep(
      SEARCH_RATE_LIMIT - (Date.now() - lastTime),
      signal,
    ).then(() => {
      lastTime = Date.now();
      return doSearch(query, num, signal);
    });
  } else {
    lastTime = Date.now();
    lastSearch = ourSearch = doSearch(query, num, signal);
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

  return parseResults(domino, html, num);
}
