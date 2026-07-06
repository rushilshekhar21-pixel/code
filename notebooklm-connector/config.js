// Selectors for claude.ai and notebooklm.google.com change without notice
// since neither offers a stable public web UI contract. If the script
// stops working, open DevTools on the live page, inspect the element in
// question, and update the selector here — nothing else should need to
// change.
module.exports = {
  claude: {
    url: "https://claude.ai/new",
    // The chat composer is a ProseMirror contenteditable div, not a
    // <textarea>.
    inputSelector: 'div.ProseMirror[contenteditable="true"]',
    sendButtonSelector: 'button[aria-label="Send message"]',
    // Each turn (user + assistant) renders as one of these; we read the
    // text of the last one after it stops changing.
    messageSelector: '[data-testid="chat-message"]',
  },
  notebooklm: {
    url: "https://notebooklm.google.com/",
    inputSelector: 'textarea, div[contenteditable="true"]',
    sendButtonSelector: 'button[aria-label="Submit"], button[aria-label="Send"]',
  },
  // How long to wait, in ms, for Claude's reply to fully stream in before
  // giving up. Streaming responses are detected by polling the last
  // message's text and waiting for it to stop changing (see
  // waitForStableText in connector.js), not by a fixed sleep.
  responseTimeoutMs: 120_000,
  pollIntervalMs: 500,
  stableChecksRequired: 3,
};
