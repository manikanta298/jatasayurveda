process.env.NODE_ENV = "test";
// Agenda opens its own connection on import; point it at a closed local port so it fails fast.
process.env.MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:1/health-test";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const app = require("../app");

function get(server, path) {
  return new Promise((resolve, reject) => {
    http
      .get({ port: server.address().port, path }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(body || "{}") }));
      })
      .on("error", reject);
  });
}

test("health endpoints respond without a database", async () => {
  const server = app.listen(0);
  try {
    const live = await get(server, "/healthz");
    assert.equal(live.status, 200);
    assert.equal(live.body.status, "ok");

    // Not listening-flag/DB ready in tests -> readiness must report 503, not hang.
    const ready = await get(server, "/readyz");
    assert.equal(ready.status, 503);
    assert.equal(ready.body.status, "not_ready");
  } finally {
    server.close();
  }
});

test("status dashboard is served as HTML", async () => {
  const server = app.listen(0);
  try {
    const res = await new Promise((resolve, reject) =>
      http.get({ port: server.address().port, path: "/status" }, (r) => {
        let b = "";
        r.on("data", (c) => (b += c));
        r.on("end", () => resolve({ status: r.statusCode, type: r.headers["content-type"], body: b }));
      }).on("error", reject)
    );
    assert.equal(res.status, 200);
    assert.match(res.type, /text\/html/);
    assert.match(res.body, /JATA API Status/);
  } finally {
    server.close();
  }
});

// Agenda/mongo handles keep the process alive; exit once assertions are done.
test.after(() => setTimeout(() => process.exit(process.exitCode || 0), 100).unref());
