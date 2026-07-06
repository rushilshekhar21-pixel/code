#!/usr/bin/env node
// Bridges Claude.ai and NotebookLM over their web UIs: a prompt goes to
// Claude, Claude's finished reply is pasted into NotebookLM's chat box and
// submitted. Both sites require a real logged-in session, so this drives
// two persistent Chrome profiles rather than a fresh headless context.
//
// This is a personal-productivity script, not an official integration —
// automating either site's web UI may run against its terms of service.
// Keep request volume low and don't run it unattended at scale.

const path = require("path");
const readline = require("readline");
const { chromium } = require("playwright");
const config = require("./config");

require("dotenv").config({ path: path.join(__dirname, ".env") });

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing ${name}. Copy .env.example to .env and fill in your Chrome profile paths.`
    );
  }
  return value;
}

async function waitForStableText(getText, { timeoutMs, pollIntervalMs, stableChecksRequired }) {
  const deadline = Date.now() + timeoutMs;
  let previous = null;
  let stableCount = 0;

  while (Date.now() < deadline) {
    const current = await getText();
    if (current && current === previous) {
      stableCount += 1;
      if (stableCount >= stableChecksRequired) {
        return current;
      }
    } else {
      stableCount = 0;
    }
    previous = current;
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error("Timed out waiting for Claude's response to finish streaming.");
}

async function askClaude(page, prompt) {
  await page.locator(config.claude.inputSelector).click();
  await page.locator(config.claude.inputSelector).fill(prompt);
  await page.locator(config.claude.sendButtonSelector).click();

  const lastMessage = () => page.locator(config.claude.messageSelector).last();
  await lastMessage().waitFor({ state: "visible", timeout: config.responseTimeoutMs });

  return waitForStableText(() => lastMessage().textContent(), {
    timeoutMs: config.responseTimeoutMs,
    pollIntervalMs: config.pollIntervalMs,
    stableChecksRequired: config.stableChecksRequired,
  });
}

async function sendToNotebookLM(page, text) {
  const input = page.locator(config.notebooklm.inputSelector).first();
  await input.click();
  await input.fill(text);
  await page.locator(config.notebooklm.sendButtonSelector).first().click();
}

async function readPromptsFromArgsOrStdin() {
  const argPrompt = process.argv.slice(2).join(" ").trim();
  if (argPrompt) {
    return [argPrompt];
  }

  console.log("No prompt argument given — reading prompts from stdin, one per line (Ctrl+D to stop).");
  const rl = readline.createInterface({ input: process.stdin });
  const prompts = [];
  for await (const line of rl) {
    const trimmed = line.trim();
    if (trimmed) prompts.push(trimmed);
  }
  return prompts;
}

async function main() {
  const claudeProfileDir = requireEnv("CLAUDE_PROFILE_DIR");
  const notebooklmProfileDir = requireEnv("NOTEBOOKLM_PROFILE_DIR");
  const channel = process.env.CHROME_CHANNEL || "chrome";
  const headless = (process.env.HEADLESS || "false").toLowerCase() === "true";

  const prompts = await readPromptsFromArgsOrStdin();
  if (prompts.length === 0) {
    console.error("No prompts to send. Pass one as an argument or pipe lines into stdin.");
    process.exitCode = 1;
    return;
  }

  const claudeContext = await chromium.launchPersistentContext(claudeProfileDir, {
    channel,
    headless,
  });
  const notebookContext = await chromium.launchPersistentContext(notebooklmProfileDir, {
    channel,
    headless,
  });

  try {
    const claudePage = claudeContext.pages()[0] || (await claudeContext.newPage());
    const notebookPage = notebookContext.pages()[0] || (await notebookContext.newPage());

    await claudePage.goto(config.claude.url);
    await notebookPage.goto(config.notebooklm.url);

    for (const [index, prompt] of prompts.entries()) {
      console.log(`\n[${index + 1}/${prompts.length}] Asking Claude: ${prompt}`);
      const response = await askClaude(claudePage, prompt);
      console.log(`Claude replied (${response.length} chars). Forwarding to NotebookLM...`);
      await sendToNotebookLM(notebookPage, response);
      console.log("Sent to NotebookLM.");
    }
  } finally {
    await claudeContext.close();
    await notebookContext.close();
  }
}

main().catch((err) => {
  console.error("notebooklm-connector failed:", err.message);
  process.exitCode = 1;
});
