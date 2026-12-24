#!/usr/bin/env node
// Bridges Claude.ai and NotebookLM over their web UIs: a prompt goes to
// Claude, Claude's finished reply is pasted into NotebookLM's chat box and
// submitted. Both sites require a real logged-in session, so this drives
// two persistent Chrome profiles rather than a fresh headless context.
//
// This is a personal-productivity script, not an official integration.
// Read "Before you rely on this" in README.md: Anthropic's consumer terms
// restrict automated access to claude.ai.

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { spawn } = require("child_process");
const { chromium } = require("playwright");
const defaultConfig = require("./config");

// Put on every reply that is already on the page before a prompt is sent, so
// an old reply is never mistaken for the new one.
const SEEN_ATTRIBUTE = "data-connector-seen";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function requireEnv(env, name) {
  const value = (env[name] || "").trim();
  if (!value) {
    throw new Error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

// Chrome 136 and later refuse automation on the everyday Chrome data folder,
// and Playwright needs the data folder itself, not a "Profile 1" inside it.
const EVERYDAY_CHROME_DIR =
  /(\/Google\/Chrome[^/]*\/User Data|\/Application Support\/Google\/Chrome[^/]*|\/\.config\/(google-chrome[^/]*|chromium))(\/|$)/i;

function resolveProfileDir(env, name) {
  const dir = path.resolve(requireEnv(env, name));
  if (EVERYDAY_CHROME_DIR.test(dir.replace(/\\/g, "/"))) {
    throw new Error(
      `${name} points inside your everyday Chrome data folder, which Chrome does not let scripts drive. ` +
        `Use a new, separate folder, then run "npm run login" to sign in there.`
    );
  }
  return dir;
}

function loadSettings(env) {
  const claudeProfileDir = resolveProfileDir(env, "CLAUDE_PROFILE_DIR");
  const notebooklmProfileDir = resolveProfileDir(env, "NOTEBOOKLM_PROFILE_DIR");
  if (claudeProfileDir === notebooklmProfileDir) {
    throw new Error("CLAUDE_PROFILE_DIR and NOTEBOOKLM_PROFILE_DIR must be two different folders.");
  }
  return {
    claudeProfileDir,
    notebooklmProfileDir,
    claudeUrl: (env.CLAUDE_URL || "").trim() || defaultConfig.claude.url,
    channel: (env.CHROME_CHANNEL || "").trim() || undefined,
    headless: (env.HEADLESS || "").trim().toLowerCase() === "true",
  };
}

function requireNotebookUrl(env) {
  const value = requireEnv(env, "NOTEBOOKLM_NOTEBOOK_URL");
  if (!URL.canParse(value) || !/\/notebook\/[^/]+/.test(new URL(value).pathname)) {
    throw new Error(
      "NOTEBOOKLM_NOTEBOOK_URL must be the address of one open notebook, " +
        "such as https://notebook.google.com/notebook/<id>. The home page has no chat box."
    );
  }
  return value;
}

async function openChat(page, url, site) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  try {
    await page
      .locator(site.inputSelector)
      .first()
      .waitFor({ state: "visible", timeout: site.inputTimeoutMs });
  } catch (err) {
    if (err.name !== "TimeoutError") throw err;
    throw new Error(
      `No chat box appeared on ${site.name} (the page is now ${page.url()}). ` +
        `If the window shows a sign-in page, run "npm run login". ` +
        `Otherwise the site has probably changed: update inputSelector in config.js.`
    );
  }
}

// Polls read() until isDone(state) has held, with the same text, for
// stableChecksRequired polls in a row.
async function waitForStableText(read, isDone, { timeoutMs, pollIntervalMs, stableChecksRequired, timeoutMessage }) {
  const deadline = Date.now() + timeoutMs;
  let previous = null;
  let stableCount = 0;

  while (Date.now() < deadline) {
    const state = await read();
    if (state && state.text && isDone(state)) {
      stableCount = state.text === previous ? stableCount + 1 : 0;
      if (stableCount >= stableChecksRequired) return state.text;
      previous = state.text;
    } else {
      previous = null;
      stableCount = 0;
    }
    await sleep(pollIntervalMs);
  }

  throw new Error(timeoutMessage);
}

// A saved conversation can load after the chat box does. Wait until the
// number of replies stops changing, then mark them all as old.
async function markExistingReplies(page, replySelector, { historySettleMs, pollIntervalMs }) {
  const replies = page.locator(replySelector);
  let count = await replies.count();
  let settledSince = Date.now();
  const deadline = Date.now() + historySettleMs * 5;
  while (Date.now() - settledSince < historySettleMs && Date.now() < deadline) {
    await sleep(pollIntervalMs);
    const next = await replies.count();
    if (next !== count) {
      count = next;
      settledSince = Date.now();
    }
  }
  await replies.evaluateAll(
    (nodes, attribute) => nodes.forEach((node) => node.setAttribute(attribute, "")),
    SEEN_ATTRIBUTE
  );
}

// Reads the newest reply, or null while the page has no reply to the prompt
// that was just sent.
function readNewReply(page, site) {
  return page.evaluate(
    ({ site, seen }) => {
      const messages = document.querySelectorAll(`${site.userMessageSelector}, ${site.replySelector}`);
      const last = messages[messages.length - 1];
      if (!last || !last.matches(site.replySelector) || last.hasAttribute(seen)) return null;

      const blocks = [...last.querySelectorAll(site.replyTextSelector)].filter(
        (block) => !block.parentElement.closest(site.replyTextSelector)
      );
      const hidden = site.ignoreInReplySelector
        ? [...last.querySelectorAll(site.ignoreInReplySelector)]
        : [];
      // innerText keeps line breaks and leaves out anything not displayed.
      const displays = hidden.map((node) => node.style.display);
      hidden.forEach((node) => (node.style.display = "none"));
      const text = blocks
        .map((block) => block.innerText.trim())
        .filter(Boolean)
        .join("\n\n");
      hidden.forEach((node, i) => (node.style.display = displays[i]));

      const stop = site.stopButtonSelector && document.querySelector(site.stopButtonSelector);
      return {
        text,
        streaming: last.getAttribute("data-is-streaming") === "true" || Boolean(stop),
        complete: !site.replyCompleteSelector || Boolean(last.querySelector(site.replyCompleteSelector)),
      };
    },
    { site, seen: SEEN_ATTRIBUTE }
  );
}

async function submit(page, site, text) {
  const input = page.locator(site.inputSelector).first();
  await input.fill(text, { timeout: site.inputTimeoutMs });

  const button = page.locator(site.sendButtonSelector).first();
  const readInput = () => input.evaluate((el) => (el.value ?? el.textContent).trim());
  const isUsable = () =>
    button.evaluate(
      (el) =>
        !el.matches(":disabled, [aria-disabled='true']") &&
        !el.querySelector("button:disabled, button[aria-disabled='true']")
    );

  const deadline = Date.now() + site.inputTimeoutMs;
  while (!((await button.count()) && (await isUsable()))) {
    if (Date.now() > deadline) {
      throw new Error(
        `The send button on ${site.name} never became usable. The text may be too long for the box, ` +
          `or the site has changed: check sendButtonSelector in config.js.`
      );
    }
    await sleep(100);
  }
  await button.click({ timeout: site.inputTimeoutMs });

  // Both sites empty the box once they accept a message.
  while ((await input.count()) && (await readInput())) {
    if (Date.now() > deadline) {
      throw new Error(`${site.name} did not accept the message: the text is still in the chat box.`);
    }
    await sleep(100);
  }
}

async function askClaude(page, prompt, config = defaultConfig) {
  await markExistingReplies(page, config.claude.replySelector, config);
  await submit(page, config.claude, prompt);
  return waitForStableText(
    () => readNewReply(page, config.claude),
    (state) => !state.streaming && state.complete,
    {
      timeoutMs: config.responseTimeoutMs,
      pollIntervalMs: config.pollIntervalMs,
      stableChecksRequired: config.stableChecksRequired,
      timeoutMessage: "Timed out waiting for Claude's reply to finish. Nothing was sent to NotebookLM for this prompt.",
    }
  );
}

// Waits for NotebookLM's answer too. While it is answering, its send button
// is a stop button, so sending the next message early would cut it off, and
// so would closing the window.
async function sendToNotebookLM(page, text, config = defaultConfig) {
  await markExistingReplies(page, config.notebooklm.replySelector, config);
  await submit(page, config.notebooklm, text);
  return waitForStableText(
    () => readNewReply(page, config.notebooklm),
    (state) => !state.streaming && state.complete,
    {
      timeoutMs: config.responseTimeoutMs,
      pollIntervalMs: config.pollIntervalMs,
      stableChecksRequired: config.stableChecksRequired,
      timeoutMessage: "Claude's reply was sent to NotebookLM, but NotebookLM's answer did not finish in time.",
    }
  );
}

async function readPrompts(args, stdin) {
  const argPrompt = args.join(" ").trim();
  if (argPrompt) {
    return [argPrompt];
  }

  console.log("No prompt argument given. Reading prompts from stdin, one per line (Ctrl+D to stop, or Ctrl+Z then Enter on Windows).");
  const rl = readline.createInterface({ input: stdin });
  const prompts = [];
  for await (const line of rl) {
    const trimmed = line.trim();
    if (trimmed) prompts.push(trimmed);
  }
  return prompts;
}

function launchProfile(profileDir, { channel, headless }) {
  return chromium.launchPersistentContext(profileDir, {
    channel,
    headless,
    // Playwright normally swaps the system keychain for a dummy one. Chrome
    // encrypts cookies with the real one during "npm run login", so with the
    // dummy it could not read them and every run would look signed out.
    ignoreDefaultArgs: ["--use-mock-keychain", "--password-store=basic"],
  });
}

async function relay(prompts, settings, notebookUrl, config = defaultConfig) {
  const contexts = [];
  try {
    for (const dir of [settings.claudeProfileDir, settings.notebooklmProfileDir]) {
      contexts.push(await launchProfile(dir, settings));
    }
    const [claudePage, notebookPage] = await Promise.all(
      contexts.map(async (context) => context.pages()[0] || context.newPage())
    );

    // Check both sites before spending a Claude message.
    await openChat(claudePage, settings.claudeUrl, config.claude);
    await openChat(notebookPage, notebookUrl, config.notebooklm);

    for (const [index, prompt] of prompts.entries()) {
      console.log(`\n[${index + 1}/${prompts.length}] Asking Claude: ${prompt}`);
      const reply = await askClaude(claudePage, prompt, config);
      console.log(`Claude replied (${reply.length} chars). Forwarding to NotebookLM...`);
      const answer = await sendToNotebookLM(notebookPage, reply, config);
      console.log(`NotebookLM answered:\n${answer}`);
    }
  } finally {
    await Promise.allSettled(contexts.map((context) => context.close()));
  }
}

function findBrowser(env, channel) {
  if (env.CHROME_PATH) return env.CHROME_PATH;
  if (!channel) return chromium.executablePath();
  if (channel === "chrome") {
    const candidates = {
      win32: [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA]
        .filter(Boolean)
        .map((root) => path.join(root, "Google", "Chrome", "Application", "chrome.exe")),
      darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
      linux: ["/opt/google/chrome/chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"],
    }[process.platform];
    const found = (candidates || []).find((file) => fs.existsSync(file));
    if (found) return found;
  }
  throw new Error(`Could not find the "${channel}" browser. Set CHROME_PATH in .env to its program file.`);
}

// Opens each profile in an ordinary browser window, with no automation
// attached, so the person can sign in by hand.
async function login(settings, env, config = defaultConfig) {
  const browser = findBrowser(env, settings.channel);
  const profiles = [
    [config.claude.name, settings.claudeProfileDir, settings.claudeUrl],
    [config.notebooklm.name, settings.notebooklmProfileDir, config.notebooklm.url],
  ];
  for (const [name, dir, url] of profiles) {
    fs.mkdirSync(dir, { recursive: true });
    console.log(`Sign in to ${name} in the window that opens, then quit that browser to continue.`);
    await new Promise((resolve, reject) => {
      spawn(browser, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", url], {
        stdio: "ignore",
      })
        .on("error", reject)
        .on("exit", resolve);
    });
  }
  console.log("Done. Both profiles are ready.");
}

async function main() {
  require("dotenv").config({ path: path.join(__dirname, ".env") });
  const args = process.argv.slice(2);
  const settings = loadSettings(process.env);

  if (args[0] === "--login") {
    await login(settings, process.env);
    return;
  }

  const notebookUrl = requireNotebookUrl(process.env);
  const prompts = await readPrompts(args, process.stdin);
  if (prompts.length === 0) {
    throw new Error("No prompts to send. Pass one as an argument or pipe lines into stdin.");
  }
  await relay(prompts, settings, notebookUrl);
}

if (require.main === module) {
  main().catch((err) => {
    console.error("notebooklm-connector failed:", err.message);
    process.exitCode = 1;
  });
}

module.exports = { askClaude, sendToNotebookLM, openChat, loadSettings, requireNotebookUrl };
