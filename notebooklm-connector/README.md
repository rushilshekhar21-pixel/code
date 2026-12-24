# notebooklm-connector

A local script that relays a Claude.ai chat reply into NotebookLM, driving
two real, already-logged-in Chrome profiles with Playwright. Built after
`/plugin install notebooklm-connector@claude-code-zero` turned out not to be
available in Claude Code's web/remote environment — this is a standalone
replacement, not that plugin's source.

Google renamed NotebookLM to Gemini Notebook in July 2026 and moved it to
notebook.google.com. This README keeps the old name.

## Setup

You need Node 22 or later and Google Chrome.

1. `npm install` (from this directory).
2. `cp .env.example .env` and fill in two new, separate profile folders and
   the address of the notebook that should receive Claude's replies.
3. `npm run login`. It opens an ordinary Chrome window for each site in turn.
   Sign in, then quit that Chrome before the next one opens (on a Mac use
   Cmd+Q, because closing the window leaves Chrome running).
4. Run it:
   ```
   node connector.js "Summarize the attached paper in three bullet points"
   ```
   Or pipe multiple prompts, one per line, and omit the argument:
   ```
   cat prompts.txt | node connector.js
   ```

For each prompt it waits for Claude's finished reply, submits that reply in
the notebook's chat, waits for the notebook's answer and prints it. All
prompts in one run go to the same Claude chat. If anything fails, the run
stops with an error and exit code 1. The reply is passed on as plain text, so
bold, links and list numbering are lost.

## Why separate profiles

Chrome 136 and later [do not let scripts drive your everyday Chrome
folder](https://developer.chrome.com/blog/remote-debugging-port), so the
script keeps its own. It uses one per site so that the two sign-ins stay
apart. Treat these folders like passwords: anyone who copies them may get
into your accounts.

## Before you rely on this

- **Anthropic's terms restrict this.** Its [consumer
  terms](https://www.anthropic.com/legal/consumer-terms) (section 3) do not
  allow access to its services by bots or scripts except with an Anthropic
  API key or where Anthropic explicitly permits it. Running this against
  claude.ai may put your account at risk. Getting the reply from the Claude
  API instead would avoid that. Check Google's terms for the notebook side.
- **This hasn't been run against the live sites.** The tests use local pages
  that imitate both sites, built from public descriptions of their markup
  from October to December 2026. Watch the windows on your first run.
- **Selectors will drift.** `config.js` holds every CSS selector. When the
  script stops finding an element, open DevTools on the live page and update
  the selector there.

## Tests

`npm test` runs the script against the mock pages in `test/mocks` in a hidden
Chrome. It needs no sign-in and never contacts either site. To use
Playwright's own Chromium instead of Chrome, run `npx playwright install
chromium` and set `TEST_CHROME_CHANNEL=chromium`.
