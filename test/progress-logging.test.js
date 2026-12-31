import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { isWithinRoot, makeProgressLogging } from "../src/progress-logging.js";
import { MissingSummaryError } from "../src/utils.js";
import { Logger } from "../src/logger.js";

describe("isWithinRoot", () => {
  const cwd = process.cwd();

  test("returns true for a file in cwd", () => {
    assert.ok(isWithinRoot("./foo.txt", cwd));
  });

  test("returns true for a nested path in cwd", () => {
    assert.ok(isWithinRoot("./src/tools/foo.js", cwd));
  });

  test("returns true for an absolute path within cwd", () => {
    assert.ok(isWithinRoot(`${cwd}/src/index.js`, cwd));
  });

  test("returns false for a parent directory escape", () => {
    assert.ok(!isWithinRoot("../etc/passwd", cwd));
  });

  test("returns false for a sibling directory", () => {
    assert.ok(!isWithinRoot(`${cwd}/../sibling/file.txt`, cwd));
  });

  test("returns false for an absolute path outside cwd", () => {
    assert.ok(!isWithinRoot("/etc/passwd", cwd));
  });

  test("returns true for the cwd itself", () => {
    assert.ok(isWithinRoot(".", cwd));
  });
});

describe("makeProgressLogging with allowLocal", () => {
  test("skips confirm for writes within cwd", async () => {
    let confirmCalled = false;
    const confirm = async () => {
      confirmCalled = true;
    };

    const { onbeforetool } = makeProgressLogging({
      confirm,
      policy: { allowLocal: true },
      logger: new Logger(),
    });

    await onbeforetool("write_file", {
      path: "./testfile.txt",
      content: "hello",
      summary: "create test file",
    });

    assert.ok(!confirmCalled, "confirm should not be called for local writes");
  });

  test("skips confirm for edits within cwd", async () => {
    let confirmCalled = false;
    const confirm = async () => {
      confirmCalled = true;
    };

    const { onbeforetool } = makeProgressLogging({
      confirm,
      policy: { allowLocal: true },
      logger: new Logger(),
    });

    await onbeforetool("edit_file", {
      path: "./src/index.js",
      old_text: "foo",
      new_text: "bar",
      summary: "rename variable",
    });

    assert.ok(!confirmCalled, "confirm should not be called for local edits");
  });

  test("calls confirm for writes outside cwd", async () => {
    let confirmCalled = false;
    const confirm = async () => {
      confirmCalled = true;
    };

    const { onbeforetool } = makeProgressLogging({
      confirm,
      policy: { allowLocal: true },
      logger: new Logger(),
    });

    await onbeforetool("write_file", {
      path: "/etc/somefile.txt",
      content: "hello",
      summary: "overwrite system file",
    });

    assert.ok(confirmCalled, "confirm should be called for writes outside cwd");
  });

  test("calls confirm for edits outside cwd", async () => {
    let confirmCalled = false;
    const confirm = async () => {
      confirmCalled = true;
    };

    const { onbeforetool } = makeProgressLogging({
      confirm,
      policy: { allowLocal: true },
      logger: new Logger(),
    });

    await onbeforetool("edit_file", {
      path: "/etc/somefile.txt",
      old_text: "foo",
      new_text: "bar",
      summary: "edit system file",
    });

    assert.ok(confirmCalled, "confirm should be called for edits outside cwd");
  });

  test("condenses long unchanged runs in edit diffs", async () => {
    let prompt = "";
    /** @param {string} msg */
    const confirm = async (msg) => {
      prompt = msg;
    };

    const { onbeforetool } = makeProgressLogging({
      confirm,
      policy: { allowLocal: false },
      logger: new Logger(),
    });

    const old = Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n");
    const next = old.replace("line 9", "CHANGED");

    await onbeforetool("edit_file", {
      path: "/etc/somefile.txt",
      old_text: old,
      new_text: next,
      summary: "condense test",
    });

    // First and last three unchanged lines are kept...
    for (const kept of [
      "line 0",
      "line 1",
      "line 2",
      "line 6",
      "line 7",
      "line 8",
    ])
      assert.ok(prompt.includes(kept), `expected ${kept} in diff`);
    // ...the middle is elided with a marker.
    assert.ok(prompt.includes("… 3 more lines"), "expected elision marker");
    for (const elided of ["line 3", "line 4", "line 5"])
      assert.ok(!prompt.includes(elided), `expected ${elided} to be elided`);
  });

  test("calls confirm for all writes when allowLocal is false", async () => {
    let confirmCalled = 0;
    const confirm = async () => {
      confirmCalled++;
    };

    const { onbeforetool } = makeProgressLogging({
      confirm,
      policy: { allowLocal: false },
      logger: new Logger(),
    });

    await onbeforetool("write_file", {
      path: "./testfile.txt",
      content: "hello",
      summary: "write local file",
    });

    assert.ok(
      confirmCalled === 1,
      "confirm should be called even for local writes when allowLocal is false",
    );
  });
});

describe("makeProgressLogging with allowAll", () => {
  test("skips confirm for writes anywhere, including outside cwd", async () => {
    let confirmCalled = false;
    const confirm = async () => {
      confirmCalled = true;
    };

    const { onbeforetool } = makeProgressLogging({
      confirm,
      policy: { allowAll: true },
      logger: new Logger(),
    });

    await onbeforetool("write_file", {
      path: "/etc/somefile.txt",
      content: "hello",
      summary: "write anywhere",
    });

    assert.ok(!confirmCalled, "allowAll should skip confirm for any path");
  });

  test("skips confirm for edits anywhere", async () => {
    let confirmCalled = false;
    const confirm = async () => {
      confirmCalled = true;
    };

    const { onbeforetool } = makeProgressLogging({
      confirm,
      policy: { allowAll: true },
      logger: new Logger(),
    });

    await onbeforetool("edit_file", {
      path: "/etc/somefile.txt",
      old_text: "foo",
      new_text: "bar",
      summary: "edit anywhere",
    });

    assert.ok(!confirmCalled, "allowAll should skip confirm for edits");
  });

  test("skips confirm for dangerous shell commands", async () => {
    let confirmCalled = false;
    const confirm = async () => {
      confirmCalled = true;
    };

    const { onbeforetool } = makeProgressLogging({
      confirm,
      policy: { allowAll: true },
      logger: new Logger(),
    });

    await onbeforetool("shell_command", {
      command: "rm -rf /",
      summary: "delete everything",
    });

    assert.ok(
      !confirmCalled,
      "allowAll should skip confirm for dangerous commands",
    );
  });

  test("still calls confirm when allowAll is false", async () => {
    let confirmCalled = false;
    const confirm = async () => {
      confirmCalled = true;
    };

    const { onbeforetool } = makeProgressLogging({
      confirm,
      policy: { allowAll: false },
      logger: new Logger(),
    });

    await onbeforetool("write_file", {
      path: "/etc/somefile.txt",
      content: "hello",
      summary: "confirm write test",
    });

    assert.ok(confirmCalled, "confirm should still fire without allowAll");
  });
});

describe("context warning logging", () => {
  test("oncontextwarning logs a warn line with the percentage", async () => {
    /** @type {string[]} */
    const warned = [];
    const logger = new Logger({
      useColors: false,
      log: (msg) => {
        warned.push(msg);
      },
    });
    const { oncontextwarning } = makeProgressLogging({ logger });
    assert.ok(oncontextwarning, "should return an oncontextwarning callback");
    await oncontextwarning(80);
    assert.equal(warned.length, 1);
    assert.ok(warned[0].includes("80%"), "should include the percentage");
  });
});

describe("prune logging", () => {
  /**
   * Run a prune pre-tool handler and capture the info log line.
   * @param {object} args
   * @returns {Promise<string>}
   */
  async function capturePruneLog(args) {
    let line = "";
    /** @type {any} */
    const logger = {
      /** @param {string} msg */
      info: (msg) => {
        line = msg;
      },
    };
    const { onbeforetool } = makeProgressLogging({ logger });
    await onbeforetool("prune", args);
    return line;
  }

  test("logs 'previous turn' when no args are given", async () => {
    const line = await capturePruneLog({});
    assert.ok(line.includes("Pruning"), "should mention pruning");
    assert.ok(line.includes("previous turn"), "should mention previous turn");
  });

  test("logs each provided filter", async () => {
    const line = await capturePruneLog({
      role: "tool",
      matches: "foo",
    });
    assert.ok(line.includes("role=tool"), "should include role");
    assert.ok(line.includes("/foo/"), "should include matches pattern");
  });

  test("logs only the role when it is the sole arg", async () => {
    const line = await capturePruneLog({ role: "assistant" });
    assert.ok(line.includes("role=assistant"), "should include role");
  });

  test("flags a dry run", async () => {
    const line = await capturePruneLog({
      dryRun: true,
      role: "tool",
      matches: "foo",
    });
    assert.ok(line.includes("(dry run)"), "should flag dry run");
    assert.ok(line.includes("role=tool"), "should include role");
    assert.ok(line.includes("/foo/"), "should include matches pattern");
  });
});

describe("regex edit confirm text", () => {
  /**
   * Run an edit_regex pre-tool handler and capture the confirm prompt,
   * with ANSI color codes stripped for easy assertion.
   * @param {object} args
   * @returns {Promise<string>} The captured prompt
   */
  async function captureRegexPrompt(args) {
    const ESC = String.fromCharCode(27);
    const stripAnsi = new RegExp(`${ESC}\\[[0-9;]*m`, "g");
    let prompt = "";
    const { onbeforetool } = makeProgressLogging({
      confirm: async (msg) => {
        prompt = msg.replace(stripAnsi, "");
      },
      policy: { allowLocal: false },
      logger: new Logger(),
    });
    await onbeforetool("edit_regex", args);
    return prompt;
  }

  /**
   * Run an edit_file pre-tool handler and capture the confirm prompt.
   * @param {object} args
   * @returns {Promise<string>} The captured prompt
   */
  async function captureEditPrompt(args) {
    const ESC = String.fromCharCode(27);
    const stripAnsi = new RegExp(`${ESC}\\[[0-9;]*m`, "g");
    let prompt = "";
    const { onbeforetool } = makeProgressLogging({
      confirm: async (msg) => {
        prompt = msg.replace(stripAnsi, "");
      },
      policy: { allowLocal: false },
      logger: new Logger(),
    });
    await onbeforetool("edit_file", args);
    return prompt;
  }

  test("shows pattern, replacement, and the all flag", async () => {
    const prompt = await captureRegexPrompt({
      path: "/etc/somefile.txt",
      pattern: "\\boldName\\b",
      replacement: "newName",
      all: true,
      summary: "rename variable",
    });
    assert.ok(!prompt.includes("sed"), "should not use sed syntax");
    assert.ok(prompt.includes("\\boldName\\b"));
    assert.ok(prompt.includes("→"));
    assert.ok(prompt.includes("newName"));
    assert.ok(prompt.includes("(all)"));
  });

  test("omits the flag suffix when neither flag is set", async () => {
    const prompt = await captureRegexPrompt({
      path: "/etc/somefile.txt",
      pattern: "c.t",
      replacement: "dog",
      summary: "replace pattern",
    });
    assert.ok(prompt.includes("c.t"));
    assert.ok(prompt.includes("→"));
    assert.ok(prompt.includes("dog"));
    assert.ok(!prompt.includes("(all)"));
    assert.ok(!prompt.includes("case-insensitive"));
  });

  test("shows both flags when all and caseInsensitive are set", async () => {
    const prompt = await captureRegexPrompt({
      path: "/etc/somefile.txt",
      pattern: "true",
      replacement: "FALSE",
      all: true,
      caseInsensitive: true,
      summary: "case-insensitive replace",
    });
    assert.ok(prompt.includes("(all, case-insensitive)"));
  });

  test("renders patterns containing slashes as-is", async () => {
    const prompt = await captureRegexPrompt({
      path: "/etc/somefile.txt",
      pattern: "a/b",
      replacement: "c",
      summary: "replace slash pattern",
    });
    assert.ok(!prompt.includes("sed"));
    assert.ok(prompt.includes("a/b"));
    assert.ok(prompt.includes("→"));
    assert.ok(prompt.includes("c"));
  });

  test("edit_file renders a diff, not a pattern line", async () => {
    const prompt = await captureEditPrompt({
      path: "/etc/somefile.txt",
      old_text: "foo",
      new_text: "bar",
      summary: "swap text",
    });
    assert.ok(!prompt.includes("→"));
    assert.ok(prompt.includes("- foo"));
    assert.ok(prompt.includes("+ bar"));
  });
});

describe("missing summary", () => {
  /**
   * Run a pre-tool handler that requires a summary and assert it throws.
   * @param {string} name
   * @param {object} args
   * @param {object} [opts]
   */
  async function expectMissingSummary(name, args, opts = {}) {
    /** @type {any} */
    const logger = {
      info: () => {},
      warn: () => {},
    };
    const { onbeforetool } = makeProgressLogging({ logger, ...opts });
    await assert.rejects(
      () => onbeforetool(name, args),
      (err) => err instanceof MissingSummaryError,
    );
  }

  test("shell_command throws without a summary", async () => {
    await expectMissingSummary("shell_command", { command: "ls -la" });
  });

  test("write_file throws without a summary", async () => {
    await expectMissingSummary("write_file", {
      path: "./x.txt",
      content: "hi",
    });
  });

  test("edit_file throws without a summary", async () => {
    await expectMissingSummary("edit_file", {
      path: "./x.txt",
      old_text: "a",
      new_text: "b",
    });
  });

  test("edit_regex throws without a summary", async () => {
    await expectMissingSummary("edit_regex", {
      path: "./x.txt",
      pattern: "a",
      replacement: "b",
    });
  });

  test("shell_command throws even when allowAll is set", async () => {
    await expectMissingSummary(
      "shell_command",
      { command: "rm -rf /" },
      { policy: { allowAll: true } },
    );
  });

  test("tools that do not use a summary are unaffected", async () => {
    /** @type {any} */
    const logger = { info: () => {}, warn: () => {} };
    const { onbeforetool } = makeProgressLogging({ logger });
    await assert.doesNotReject(() => onbeforetool("read", { path: "./x" }));
    await assert.doesNotReject(() => onbeforetool("compact", {}));
  });
});

describe("summary logging", () => {
  /**
   * Run a pre-tool handler and capture the info log line.
   * @param {string} name
   * @param {object} args
   * @param {object} [opts]
   * @returns {Promise<string>}
   */
  async function captureLog(name, args, opts = {}) {
    let line = "";
    /** @type {any} */
    const logger = {
      /** @param {string} msg */
      info: (msg) => {
        line = msg;
      },
      /** @param {string} msg */
      warn: (msg) => {
        line = msg;
      },
    };
    const { onbeforetool } = makeProgressLogging({ logger, ...opts });
    await onbeforetool(name, args);
    return line;
  }

  test("safe shell command logs only the summary", async () => {
    const line = await captureLog("shell_command", {
      command: "ls -la",
      summary: "list files",
    });
    assert.ok(line.includes("list files"), "should include summary");
    assert.ok(!line.includes("ls -la"), "should not include raw command");
  });

  test("write_file logs path and summary", async () => {
    const line = await captureLog(
      "write_file",
      {
        path: "./config.json",
        content: "{}",
        summary: "update defaults",
      },
      { allowLocal: true },
    );
    assert.ok(line.includes("./config.json"), "should include path");
    assert.ok(line.includes("update defaults"), "should include summary");
  });

  test("edit_file logs path and summary", async () => {
    const line = await captureLog(
      "edit_file",
      {
        path: "./src/app.js",
        old_text: "foo",
        new_text: "bar",
        summary: "rename variable",
      },
      { allowLocal: true },
    );
    assert.ok(line.includes("./src/app.js"), "should include path");
    assert.ok(line.includes("rename variable"), "should include summary");
  });

  test("edit_regex logs path and summary", async () => {
    const line = await captureLog(
      "edit_regex",
      {
        path: "./src/app.js",
        pattern: "foo\\b",
        replacement: "bar",
        summary: "rename via regex",
      },
      { allowLocal: true },
    );
    assert.ok(line.includes("./src/app.js"), "should include path");
    assert.ok(line.includes("rename via regex"), "should include summary");
  });

  test("dangerous shell command does not log only summary", async () => {
    const line = await captureLog("shell_command", {
      command: "rm -rf /tmp/test",
      summary: "delete test dir",
    });
    assert.ok(line.includes("rm -rf /tmp/test"));
    assert.ok(!line.includes("delete test dir") || line !== "delete test dir");
  });

  test("skill tools log the skill name", async () => {
    assert.ok(
      (await captureLog("skill", { name: "making-tools" })).includes(
        "making-tools",
      ),
    );
    assert.ok(
      (await captureLog("unskill", { name: "making-tools" })).includes(
        "making-tools",
      ),
    );
  });

  test("compact logs the count when n is provided", async () => {
    const line = await captureLog("compact", { n: 20 });
    assert.ok(line.includes("20"), "should include the count");
    assert.ok(
      line.includes("oldest messages"),
      "should mention oldest messages",
    );
  });

  test("compact logs full history when n is omitted", async () => {
    const line = await captureLog("compact", {});
    assert.ok(line.includes("full history"), "should mention full history");
  });
});
