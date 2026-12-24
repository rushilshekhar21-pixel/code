// Selectors for claude.ai and NotebookLM change without notice since neither
// offers a stable public web UI contract. If the script stops working, open
// DevTools on the live page, inspect the element in question, and update the
// selector here. Nothing else should need to change.
//
// These come from public descriptions of both sites written between October
// and December 2026. They have not been checked against a signed-in page.
module.exports = {
  claude: {
    name: "Claude",
    url: "https://claude.ai/new",
    inputTimeoutMs: 30_000,
    // The chat composer is a contenteditable div, not a <textarea>.
    inputSelector: '[data-testid="chat-input"], div.ProseMirror[contenteditable="true"]',
    sendButtonSelector: 'button[aria-label="Send message"]',
    // Only on the page while Claude is replying.
    stopButtonSelector: 'button[aria-label="Stop response"]',
    userMessageSelector: '[data-testid="user-message"]',
    // One per reply. Also carries data-is-streaming="true" while it streams.
    replySelector: '[data-testid="assistant-message"]',
    // The answer inside a reply, without the "thought for 10s" line, the
    // screen-reader heading or the buttons under it.
    replyTextSelector: ".standard-markdown, .progressive-markdown",
  },
  notebooklm: {
    name: "NotebookLM",
    // Google renamed NotebookLM to Gemini Notebook in July 2026 and moved it
    // here from notebooklm.google.com. Only used for signing in; the notebook
    // itself comes from NOTEBOOKLM_NOTEBOOK_URL.
    url: "https://notebook.google.com/",
    inputTimeoutMs: 30_000,
    inputSelector: "textarea.query-box-input",
    // A <button> in some builds and an <nb-icon-button> in others.
    sendButtonSelector: ".submit-button",
    userMessageSelector: ".from-user-container",
    replySelector: ".to-user-container",
    replyTextSelector: ".message-text-content",
    // The "Thoughts" block, which sits inside the answer.
    ignoreInReplySelector: "thinking-chain-view",
    // The copy and rating buttons, which appear once the answer is finished.
    replyCompleteSelector: ".message-actions",
  },
  // How long to wait, in ms, for one reply to finish before giving up.
  responseTimeoutMs: 300_000,
  // A finished reply must also keep the same text for this many polls.
  pollIntervalMs: 500,
  stableChecksRequired: 3,
  // How long the number of old messages must hold still before a prompt is
  // sent, so a saved chat that is still loading isn't read as a new reply.
  historySettleMs: 2_000,
};
