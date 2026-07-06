# notebooklm-connector

A local script that relays a Claude.ai chat reply into NotebookLM, driving
two real, already-logged-in Chrome profiles with Playwright. Built after
`/plugin install notebooklm-connector@claude-code-zero` turned out not to be
available in Claude Code's web/remote environment — this is a standalone
replacement, not that plugin's source.

## Why two profiles

Claude and NotebookLM (Google) sessions can't share one Chrome profile
cleanly, so the script launches two persistent contexts, each pointed at a
profile directory where you're already signed in.

## Setup

1. `npm install` (from this directory).
2. Sign into claude.ai in one Chrome profile and notebooklm.google.com in
   another, using regular Chrome (not the automated run) at least once so
   the login persists.
3. `cp .env.example .env` and fill in the two profile directory paths and,
   optionally, `CHROME_CHANNEL` / `HEADLESS`.
4. Run it:
   ```
   node connector.js "Summarize the attached paper in three bullet points"
   ```
   Or pipe multiple prompts, one per line, and omit the argument:
   ```
   cat prompts.txt | node connector.js
   ```

## Before you rely on this

- **Selectors will drift.** `config.js` holds every CSS selector used to
  find Claude's input box, its send button, its message bubbles, and
  NotebookLM's chat box. Neither site publishes a stable DOM contract, so
  when the script stops finding an element, open DevTools on the live page
  and update the selector there — that's the only place it should need to
  change.
- **This hasn't been run against the live sites.** It was written from the
  reference snippet plus general Playwright practice, not verified against
  claude.ai/NotebookLM's current markup (that requires an authenticated
  session this environment doesn't have). Treat the first run as a smoke
  test, watch the browser windows, and expect to tweak `config.js`.
- **Automating either site's web UI may run against its terms of service.**
  This is meant for light, personal, interactive use — not for scraping at
  volume or running unattended on a schedule.
- If you want something sturdier long-term, Anthropic's API
  (`api.anthropic.com`) is a supported, stable way to get Claude responses
  programmatically; there's currently no equivalent public API for
  NotebookLM, which is why this drives its web UI instead.

## What changed from the original snippet

- Profile paths and the Chrome channel come from `.env`, not hardcoded
  Windows paths.
- Claude's reply is captured by polling the last message element until its
  text stops changing (a real "response finished" signal), rather than
  reading `.textContent()` once immediately after page load.
- The generic `.your-selector` / `textarea` placeholders are replaced with
  best-guess real selectors, isolated in `config.js` for easy updates, and
  NotebookLM's send button is actually clicked (the original never
  submitted the pasted text).
- Supports one prompt via CLI arg or many prompts piped over stdin, rather
  than a single hardcoded exchange.
