require("dotenv").config();

const mongoose = require("mongoose");
const app = require("./app");
const connectDB = require("./config/db");
const ensureDefaultAdmin = require("./utils/ensureAdmin");
const { startAgenda, stopAgenda } = require("./jobs/agenda");
const health = require("./utils/health");
const mailer = require("./config/mailer");
const { isCaptchaEnforced } = require("./middleware/verifyCaptcha");
require("./jobs/emailJobs"); // registers job definitions

const PORT = process.env.PORT || 5000;

const REQUIRED_ENV = ["MONGO_URI", "JWT_SECRET"];

function checkRequiredEnv() {
  const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
  if (missing.length) {
    console.error(`[server] Missing required environment variable(s): ${missing.join(", ")}`);
    console.error("[server] Set these in your hosting provider's environment settings and redeploy.");
    process.exit(1);
  }
}

/**
 * Slow, network-bound startup work. Runs AFTER the port is bound so the host's
 * "listen" check passes immediately; /readyz reports 503 until the DB is up.
 */
async function bootstrap() {
  try {
    await connectDB();
    health.state.db = "ok";
    health.mark("db");
  } catch (err) {
    health.state.db = "failed";
    // No database = no useful API. Exit so the host restarts us cleanly.
    console.error("[server] Could not connect to MongoDB, exiting:", err.message);
    process.exit(1);
  }

  // Admin seeding and the job queue are non-critical for serving traffic:
  // run them in parallel and log failures instead of taking the API down.
  const [admin, agenda, smtp] = await Promise.allSettled([ensureDefaultAdmin(), startAgenda(), mailer.warmUp()]);
  health.state.smtp = smtp.status === "fulfilled" ? smtp.value : "failed";

  health.state.admin = admin.status === "fulfilled" ? "ok" : "failed";
  if (admin.status === "rejected") console.error("[bootstrap] Admin setup failed:", admin.reason?.message);
  health.mark("admin");

  health.state.agenda = agenda.status === "fulfilled" ? "ok" : "failed";
  if (agenda.status === "rejected") console.error("[agenda] Failed to start:", agenda.reason?.message);
  health.mark("agenda");

  console.log(`[server] Bootstrap complete in ${health.state.timings.agenda}ms`, health.state.timings);
}

function start() {
  checkRequiredEnv();

  const server = app.listen(PORT, "0.0.0.0", () => {
    health.state.listening = true;
    health.mark("listening");
    console.log(
      `[server] JATA Ayurveda API listening on port ${PORT} (${process.env.NODE_ENV || "development"}) ` +
        `in ${health.state.timings.listening}ms`
    );
    health.state.captcha = isCaptchaEnforced() ? "enforced" : "disabled";
    if (!isCaptchaEnforced()) {
      console.warn("[captcha] TURNSTILE_SECRET_KEY is not set - checkout CAPTCHA is NOT enforced");
    }
    health.startHeartbeat();
    bootstrap();
  });

  // Keep-alive above typical proxy idle timeouts (avoids intermittent 502s).
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  server.on("error", (err) => {
    console.error("[server] Listen error:", err.message);
    process.exit(1);
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal} received, shutting down gracefully`);
    // Hard stop if graceful shutdown stalls.
    setTimeout(() => process.exit(1), 10000).unref();
    server.close(async () => {
      try {
        await stopAgenda();
        await mongoose.connection.close();
      } catch (err) {
        console.error("[server] Error during shutdown:", err.message);
      }
      process.exit(0);
    });
  }
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

start();

process.on("unhandledRejection", (err) => {
  console.error("[server] Unhandled rejection:", err);
});

process.on("uncaughtException", (err) => {
  // A synchronous throw outside an Express request handler isn't caught by
  // asyncHandler/Express's error middleware and would otherwise kill the
  // process silently. Log the stack, then exit so the host restarts cleanly
  // (process state after an uncaught exception can't be trusted).
  console.error("[server] Uncaught exception:", err);
  process.exit(1);
});
