const ApiError = require("../utils/ApiError");

// In-memory token-bucket rate limiter, one bucket per visitor (IP).
//  - capacity:        max burst a visitor can spend at once
//  - refillPerMinute: sustained requests/minute allowed (tokens added continuously)
// Each request costs 1 token; an empty bucket gets HTTP 429 + Retry-After.
// State is per process (fine for a single Node instance, as on Hostinger).
const registry = new Map(); // name -> stats

function createTokenBucketLimiter({
  name,
  capacity,
  refillPerMinute,
  keyFn = (req) => req.ip || req.socket?.remoteAddress || "unknown",
  skip = () => false,
  now = Date.now,
  maxKeys = 50000,
  idleMs = 5 * 60 * 1000,
  cleanupMs = 60 * 1000,
}) {
  if (!(capacity >= 1) || !(refillPerMinute > 0)) throw new Error(`[ratelimit:${name}] invalid configuration`);

  const buckets = new Map(); // key -> { tokens, last, warned }  (Map order = least recently used first)
  const stats = { allowed: 0, blocked: 0, tracked: () => buckets.size, capacity, refillPerMinute };
  registry.set(name, stats);

  // Drop idle visitors so memory can't grow without bound.
  const timer = setInterval(() => {
    const cutoff = now() - idleMs;
    for (const [key, b] of buckets) {
      if (b.last < cutoff) buckets.delete(key);
      else break; // LRU order: the rest are newer
    }
  }, cleanupMs);
  timer.unref();

  function middleware(req, res, next) {
    if (skip(req)) return next();

    const key = keyFn(req);
    const t = now();
    let b = buckets.get(key);
    if (b) {
      buckets.delete(key); // re-insert below to keep LRU order
      b.tokens = Math.min(capacity, b.tokens + ((t - b.last) / 60000) * refillPerMinute);
      b.last = t;
    } else {
      if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value); // evict LRU
      b = { tokens: capacity, last: t, warned: false };
    }

    if (b.tokens >= 1) {
      b.tokens -= 1;
      b.warned = false;
      buckets.set(key, b);
      stats.allowed += 1;
      res.set("X-RateLimit-Limit", String(refillPerMinute));
      res.set("X-RateLimit-Remaining", String(Math.floor(b.tokens)));
      return next();
    }

    buckets.set(key, b);
    stats.blocked += 1;
    if (!b.warned) {
      b.warned = true;
      console.warn(`[ratelimit:${name}] blocking ${key}`);
    }
    const retryAfter = Math.max(1, Math.ceil(((1 - b.tokens) / refillPerMinute) * 60));
    res.set("Retry-After", String(retryAfter));
    res.set("X-RateLimit-Limit", String(refillPerMinute));
    res.set("X-RateLimit-Remaining", "0");
    return next(new ApiError(429, `Too many requests. Please wait ${retryAfter}s and try again.`));
  }

  middleware.stop = () => clearInterval(timer);
  return middleware;
}

function getRateLimitStats() {
  const out = {};
  for (const [name, s] of registry) {
    out[name] = { allowed: s.allowed, blocked: s.blocked, trackedVisitors: s.tracked(), burst: s.capacity, perMinute: s.refillPerMinute };
  }
  return out;
}

module.exports = { createTokenBucketLimiter, getRateLimitStats };
