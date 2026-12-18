const mongoose = require("mongoose");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MAX_ATTEMPTS = Number(process.env.DB_CONNECT_MAX_ATTEMPTS) || 8;
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 15000;

let listenersAttached = false;

function attachConnectionLogging() {
  if (listenersAttached) return;
  listenersAttached = true;
  const conn = mongoose.connection;
  conn.on("disconnected", () => console.warn("[db] MongoDB disconnected"));
  conn.on("reconnected", () => console.log("[db] MongoDB reconnected"));
  conn.on("error", (err) => console.error("[db] MongoDB error:", err.message));
}

/**
 * Connects to MongoDB with bounded retry + exponential backoff.
 * Designed to run in the background AFTER the HTTP server is listening, so a
 * slow/cold database can never stop the port from binding.
 * Resolves once connected; throws after MAX_ATTEMPTS so the caller can decide
 * to exit and let the host restart the process.
 */
async function connectDB() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error("MONGO_URI is not set in environment variables");
  }

  mongoose.set("strictQuery", true);
  attachConnectionLogging();

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      await mongoose.connect(uri, {
        maxPoolSize: 10,
        minPoolSize: 0, // don't block on pre-warming sockets at boot
        serverSelectionTimeoutMS: 8000, // fail each attempt fast, retry instead of one long wait
        connectTimeoutMS: 8000,
        socketTimeoutMS: 45000,
        family: 4, // skip IPv6 lookups that can stall on some hosts
        bufferTimeoutMS: 10000, // queries issued before connect fail in 10s, not hang
      });
      console.log(`[db] MongoDB connected: ${mongoose.connection.host}`);
      return;
    } catch (err) {
      console.error(`[db] Connect attempt ${attempt}/${MAX_ATTEMPTS} failed: ${err.message}`);
      if (attempt === MAX_ATTEMPTS) throw err;
      await sleep(Math.min(BASE_DELAY_MS * 2 ** (attempt - 1), MAX_DELAY_MS));
    }
  }
}

module.exports = connectDB;
