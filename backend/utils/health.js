const mongoose = require("mongoose");
const { monitorEventLoopDelay } = require("node:perf_hooks");
const { getRateLimitStats } = require("../middleware/tokenBucket");

// Shared boot/health state, updated by server.js as startup progresses.
const state = {
  startedAt: Date.now(),
  listening: false,
  db: "pending", // pending | ok | failed
  admin: "pending", // pending | ok | failed
  agenda: "pending", // pending | ok | failed
  smtp: "pending", // pending | ok | failed | skipped
  captcha: "disabled", // enforced | disabled (no TURNSTILE_SECRET_KEY)
  timings: {}, // phase -> ms since process start
};

const loop = monitorEventLoopDelay({ resolution: 20 });
loop.enable();

function mark(phase) {
  state.timings[phase] = Date.now() - state.startedAt;
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function pingDb() {
  if (mongoose.connection.readyState !== 1) return { ok: false, error: "not connected" };
  const t0 = Date.now();
  try {
    await withTimeout(mongoose.connection.db.admin().ping(), 2000);
    return { ok: true, latencyMs: Date.now() - t0 };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Liveness: process is up and the event loop is responsive. Never touches the DB,
// so a database outage can't cause the host to restart-loop a healthy process.
function liveness(req, res) {
  res.status(200).json({ status: "ok", uptimeSec: Math.round(process.uptime()) });
}

// Readiness: ready to serve real traffic (DB connected). 503 otherwise.
async function readiness(req, res) {
  const db = await pingDb();
  const ready = state.listening && db.ok;
  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "not_ready",
    db,
    startup: { db: state.db, admin: state.admin, agenda: state.agenda, smtp: state.smtp, captcha: state.captcha },
  });
}

// Detailed diagnostics for monitoring dashboards / manual debugging.
async function metrics(req, res) {
  const mem = process.memoryUsage();
  res.json({
    uptimeSec: Math.round(process.uptime()),
    startup: { ...state, timings: state.timings },
    db: await pingDb(),
    rateLimit: getRateLimitStats(),
    eventLoopDelayMs: {
      mean: +(loop.mean / 1e6).toFixed(2),
      p99: +(loop.percentile(99) / 1e6).toFixed(2),
      max: +(loop.max / 1e6).toFixed(2),
    },
    memoryMB: { rss: Math.round(mem.rss / 1048576), heapUsed: Math.round(mem.heapUsed / 1048576) },
  });
}

// Periodic one-line heartbeat so slow degradation is visible in host logs.
function startHeartbeat(intervalMs = 5 * 60 * 1000) {
  const timer = setInterval(() => {
    const mem = process.memoryUsage();
    console.log(
      `[monitor] up=${Math.round(process.uptime())}s dbState=${mongoose.connection.readyState} ` +
        `rss=${Math.round(mem.rss / 1048576)}MB loopP99=${(loop.percentile(99) / 1e6).toFixed(1)}ms`
    );
    loop.reset();
    if (loop.percentile(99) / 1e6 > 500) console.warn("[monitor] Event loop lag high (>500ms)");
  }, intervalMs);
  timer.unref();
  return timer;
}

module.exports = { state, mark, liveness, readiness, metrics, startHeartbeat };
