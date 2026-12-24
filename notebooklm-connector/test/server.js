const fs = require("fs");
const http = require("http");
const path = require("path");

const page = (name) => fs.readFileSync(path.join(__dirname, "mocks", name));

// Serves the mock pages and records what the mock notebook receives.
async function startMockServer() {
  const received = [];
  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    if (req.method === "POST" && pathname === "/received") {
      let body = "";
      for await (const chunk of req) body += chunk;
      received.push(JSON.parse(body));
      res.end();
    } else if (pathname === "/new") {
      res.setHeader("content-type", "text/html").end(page("claude.html"));
    } else if (pathname.startsWith("/notebook/")) {
      res.setHeader("content-type", "text/html").end(page("notebook.html"));
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    received,
    claudeUrl: `${origin}/new`,
    notebookUrl: `${origin}/notebook/demo`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

module.exports = { startMockServer };
