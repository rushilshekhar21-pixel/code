// Runs connector.js the way a person does, with real profile folders.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { startMockServer } = require("./server");

const connector = path.join(__dirname, "..", "connector.js");
let dir, env, server;

before(async () => {
  server = await startMockServer();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "notebooklm-connector-"));
  // Every setting is given here, so a real .env never reaches the tests.
  env = {
    ...process.env,
    CLAUDE_PROFILE_DIR: path.join(dir, "claude"),
    NOTEBOOKLM_PROFILE_DIR: path.join(dir, "notebooklm"),
    CLAUDE_URL: server.claudeUrl,
    NOTEBOOKLM_NOTEBOOK_URL: server.notebookUrl,
    CHROME_CHANNEL: process.env.TEST_CHROME_CHANNEL || "chrome",
    CHROME_PATH: "",
    HEADLESS: "true",
  };
});
after(async () => {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

function run(args, { stdin = "", overrides = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [connector, ...args], { env: { ...env, ...overrides } });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
    child.stdin.end(stdin);
  });
}

test("relays every piped prompt from Claude to the notebook", async () => {
  const { code, output } = await run([], { stdin: "alpha\n\nbeta\n" });
  assert.equal(code, 0, output);
  const messages = server.received.filter((event) => event.type === "message").map((event) => event.text);
  assert.equal(messages.length, 2);
  assert.match(messages[0], /^Reply 1 to: alpha[^]*last point$/);
  assert.match(messages[1], /^Reply 2 to: beta[^]*last point$/);
  assert.match(output, /Notebook answer 2/);
});

test("stops with a clear message when there is nothing to send", async () => {
  const { code, output } = await run([]);
  assert.equal(code, 1);
  assert.match(output, /No prompts to send/);
});

for (const [name, overrides, message] of [
  ["a missing profile folder", { CLAUDE_PROFILE_DIR: "" }, /Missing CLAUDE_PROFILE_DIR/],
  ["the notebook home page", { NOTEBOOKLM_NOTEBOOK_URL: "https://notebook.google.com/" }, /one open notebook/],
  [
    "a Windows everyday Chrome profile",
    { CLAUDE_PROFILE_DIR: "C:/Users/Me/AppData/Local/Google/Chrome/User Data/Profile 1" },
    /everyday Chrome data folder/,
  ],
  [
    "a Mac everyday Chrome profile",
    { NOTEBOOKLM_PROFILE_DIR: "/Users/me/Library/Application Support/Google/Chrome/Default" },
    /everyday Chrome data folder/,
  ],
]) {
  test(`rejects ${name}`, async () => {
    const { code, output } = await run(["hi"], { overrides });
    assert.equal(code, 1);
    assert.match(output, message);
  });
}

test("rejects one folder used for both profiles", async () => {
  const { code, output } = await run(["hi"], { overrides: { NOTEBOOKLM_PROFILE_DIR: env.CLAUDE_PROFILE_DIR } });
  assert.equal(code, 1);
  assert.match(output, /two different folders/);
});

test(
  "login opens each profile in a plain browser, one after the other",
  { skip: process.platform === "win32" && "uses a shell script as the browser" },
  async () => {
    const log = path.join(dir, "login.log");
    const browser = path.join(dir, "fake-browser");
    fs.writeFileSync(browser, `#!/bin/sh\necho "$@" >> "${log}"\n`, { mode: 0o755 });
    const { code, output } = await run(["--login"], { overrides: { CHROME_PATH: browser } });
    assert.equal(code, 0, output);
    const [claude, notebook] = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.ok(claude.includes(`--user-data-dir=${env.CLAUDE_PROFILE_DIR}`) && claude.endsWith(server.claudeUrl));
    assert.ok(notebook.includes(`--user-data-dir=${env.NOTEBOOKLM_PROFILE_DIR}`));
    assert.doesNotMatch(claude + notebook, /remote-debugging|enable-automation/);
  }
);
