// Drives the page functions against the mock pages, with short timings.
const assert = require("node:assert/strict");
const { after, afterEach, before, beforeEach, test } = require("node:test");
const { chromium } = require("playwright");
const { askClaude, openChat, sendToNotebookLM } = require("../connector");
const defaults = require("../config");
const { startMockServer } = require("./server");

const config = {
  ...defaults,
  claude: { ...defaults.claude, inputTimeoutMs: 1_500 },
  notebooklm: { ...defaults.notebooklm, inputTimeoutMs: 1_500 },
  responseTimeoutMs: 5_000,
  pollIntervalMs: 30,
  stableChecksRequired: 3,
  historySettleMs: 400,
};

let browser, page, server;
before(async () => {
  browser = await chromium.launch({ channel: process.env.TEST_CHROME_CHANNEL || "chrome" });
});
after(() => browser?.close());
beforeEach(async () => {
  server = await startMockServer();
  page = await browser.newPage();
});
afterEach(async () => {
  await page.close();
  await server.close();
});

test("returns Claude's whole reply, not the prompt or a half-written reply", async () => {
  await openChat(page, server.claudeUrl, config.claude);
  const reply = await askClaude(page, "What is an NBFC?", config);
  assert.match(reply, /^Reply 1 to: What is an NBFC\?\n+first point\nlast point$/);
});

test("a second prompt gets the second reply", async () => {
  await openChat(page, server.claudeUrl, config.claude);
  await askClaude(page, "one", config);
  assert.match(await askClaude(page, "two", config), /^Reply 2 to: two/);
});

test("does not reuse the previous reply even if the stop button can't be found", async () => {
  const noStop = { ...config, claude: { ...config.claude, stopButtonSelector: null } };
  await openChat(page, server.claudeUrl, noStop.claude);
  await askClaude(page, "one", noStop);
  assert.match(await askClaude(page, "two", noStop), /^Reply 2 to: two/);
});

test("sends a prompt that has several lines as one message", async () => {
  await openChat(page, server.claudeUrl, config.claude);
  assert.match(await askClaude(page, "line one\nline two", config), /^Reply 1 to: line one\s+line two/);
});

test("fails rather than forwarding a reply that never finishes", async () => {
  await openChat(page, `${server.claudeUrl}?stall`, config.claude);
  await assert.rejects(askClaude(page, "hi", { ...config, responseTimeoutMs: 1_500 }), /Timed out waiting for Claude/);
});

test("says how to sign in when there is no chat box", async () => {
  await assert.rejects(openChat(page, `${server.claudeUrl}?signedout`, config.claude), /npm run login/);
});

test("submits to the notebook chat box and returns the new answer, not the saved one", async () => {
  await openChat(page, server.notebookUrl, config.notebooklm);
  const answer = await sendToNotebookLM(page, "Line one\n\nLine two", config);
  assert.equal(answer, "Notebook answer 1");
  assert.deepEqual(server.received[0], { type: "message", text: "Line one\n\nLine two" });
});

test("waits for one notebook answer before sending the next message", async () => {
  await openChat(page, server.notebookUrl, config.notebooklm);
  await sendToNotebookLM(page, "first", config);
  assert.equal(await sendToNotebookLM(page, "second", config), "Notebook answer 2");
  assert.deepEqual(server.received.map((event) => event.type), ["message", "answered", "message", "answered"]);
});

test("fails when the notebook does not accept the message", async () => {
  await openChat(page, `${server.notebookUrl}?refuse`, config.notebooklm);
  await assert.rejects(sendToNotebookLM(page, "hello", config), /did not accept the message/);
});
