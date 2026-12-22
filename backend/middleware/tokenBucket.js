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

// Collapses an IP to the unit a single visitor can realistically control:
// IPv4 -> the address itself; IPv6 -> its /64 (users get a whole /64, so
// rotating addresses inside it must not mint fresh buckets).
function ipKey(ip) {
  const raw = String(ip || "unknown");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(raw);
  if (mapped) return mapped[1];
  if (!raw.includes(":")) return raw;
  const [head, tail = ""] = raw.split("::");
  const headParts = head ? head.split(":") : [];
  const tailParts = tail ? tail.split(":") : [];
  const missing = raw.includes("::") ? 8 - headParts.length - tailParts.length : 0;
  const groups = [...headParts, ...Array(Math.max(0, missing)).fill("0"), ...tailParts];
  return `${groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

const VISITOR_ID = /^[A-Za-z0-9-]{16,64}$/;

// Two-layer limiter that stays fair on shared networks:
//  1. visitor bucket: keyed by IP + the browser's anonymous X-Visitor-Id, so people
//     behind one office/college/carrier IP each get their own allowance.
//     Requests without a valid id share one bucket per IP (less trusted).
//  2. IP ceiling: a much larger bucket per IP (v6: per /64). A bot that rotates
//     visitor ids still cannot exceed this, so fake-traffic protection holds.
// `allowlist` IPs (e.g. your own office) bypass both.
function createVisitorLimiter({ name, visitor, ip, allowlist = [], skip = () => false, now }) {
  const allowed = new Set(allowlist);
  const bypass = (req) => skip(req) || allowed.has(req.ip);
  const perVisitor = createTokenBucketLimiter({
    name: `${name}:visitor`,
    ...visitor,
    now,
    skip: bypass,
    keyFn: (req) => {
      const id = req.get?.("x-visitor-id") ?? req.headers?.["x-visitor-id"];
      return VISITOR_ID.test(id || "") ? `${ipKey(req.ip)}|${id}` : ipKey(req.ip);
    },
  });
  const perIp = createTokenBucketLimiter({
    name: `${name}:ip`,
    ...ip,
    now,
    skip: bypass,
    keyFn: (req) => ipKey(req.ip),
  });
  const middleware = (req, res, next) => perVisitor(req, res, (err) => (err ? next(err) : perIp(req, res, next)));
  middleware.stop = () => { perVisitor.stop(); perIp.stop(); };
  return middleware;
}

function getRateLimitStats() {
  const out = {};
  for (const [name, s] of registry) {
    out[name] = { allowed: s.allowed, blocked: s.blocked, trackedVisitors: s.tracked(), burst: s.capacity, perMinute: s.refillPerMinute };
  }
  return out;
}

module.exports = { createTokenBucketLimiter, createVisitorLimiter, getRateLimitStats, ipKey };
