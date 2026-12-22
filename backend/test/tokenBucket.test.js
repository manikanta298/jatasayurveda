process.env.NODE_ENV = "test";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createTokenBucketLimiter, getRateLimitStats } = require("../middleware/tokenBucket");

function harness(opts) {
  let t = 1_000_000;
  const limiter = createTokenBucketLimiter({ now: () => t, ...opts });
  const hit = (ip) => {
    const headers = {};
    let err;
    limiter({ ip, method: "GET", path: "/" }, { set: (k, v) => (headers[k] = v) }, (e) => (err = e));
    return { err, headers };
  };
  return { hit, advance: (ms) => (t += ms), limiter };
}

test("allows a burst, then blocks with 429 + Retry-After", () => {
  const { hit, limiter } = harness({ name: "t1", capacity: 3, refillPerMinute: 60 });
  for (let i = 0; i < 3; i++) assert.equal(hit("1.1.1.1").err, undefined);
  const blocked = hit("1.1.1.1");
  assert.equal(blocked.err.statusCode, 429);
  assert.equal(blocked.headers["Retry-After"], "1");
  limiter.stop();
});

test("tokens refill over time (60/min = 1 per second)", () => {
  const { hit, advance, limiter } = harness({ name: "t2", capacity: 2, refillPerMinute: 60 });
  hit("2.2.2.2"); hit("2.2.2.2");
  assert.equal(hit("2.2.2.2").err.statusCode, 429);
  advance(1000);
  assert.equal(hit("2.2.2.2").err, undefined);
  assert.equal(hit("2.2.2.2").err.statusCode, 429);
  advance(10 * 60 * 1000); // long idle never exceeds capacity
  assert.equal(hit("2.2.2.2").err, undefined);
  assert.equal(hit("2.2.2.2").err, undefined);
  assert.equal(hit("2.2.2.2").err.statusCode, 429);
  limiter.stop();
});

test("visitors have separate buckets; skip() bypasses; stats are tracked", () => {
  const { hit, limiter } = harness({ name: "t3", capacity: 1, refillPerMinute: 1 });
  assert.equal(hit("3.3.3.3").err, undefined);
  assert.equal(hit("3.3.3.3").err.statusCode, 429);
  assert.equal(hit("4.4.4.4").err, undefined); // different visitor unaffected
  const s = getRateLimitStats().t3;
  assert.equal(s.allowed, 2);
  assert.equal(s.blocked, 1);
  assert.equal(s.trackedVisitors, 2);

  const skipper = createTokenBucketLimiter({ name: "t4", capacity: 1, refillPerMinute: 1, skip: () => true });
  for (let i = 0; i < 5; i++) {
    let err;
    skipper({ ip: "5.5.5.5" }, { set() {} }, (e) => (err = e));
    assert.equal(err, undefined);
  }
  limiter.stop(); skipper.stop();
});

test("memory is bounded: oldest visitor is evicted at maxKeys", () => {
  const { hit, limiter } = harness({ name: "t5", capacity: 1, refillPerMinute: 1, maxKeys: 2 });
  hit("a"); hit("b"); hit("c");
  assert.equal(getRateLimitStats().t5.trackedVisitors, 2);
  limiter.stop();
});

const { createVisitorLimiter, ipKey } = require("../middleware/tokenBucket");

function vreq(ip, id) {
  return { ip, method: "GET", path: "/", get: (h) => (h.toLowerCase() === "x-visitor-id" ? id : undefined) };
}
function vhit(limiter, ip, id) {
  let err;
  limiter(vreq(ip, id), { set() {} }, (e) => (err = e));
  return err;
}
const uid = (n) => `visitor-${String(n).padStart(10, "0")}`;

test("shared IP: each browser keeps its own allowance", () => {
  const l = createVisitorLimiter({ name: "v1", visitor: { capacity: 2, refillPerMinute: 1 }, ip: { capacity: 100, refillPerMinute: 100 } });
  assert.equal(vhit(l, "9.9.9.9", uid(1)), undefined);
  assert.equal(vhit(l, "9.9.9.9", uid(1)), undefined);
  assert.equal(vhit(l, "9.9.9.9", uid(1)).statusCode, 429); // visitor 1 exhausted
  assert.equal(vhit(l, "9.9.9.9", uid(2)), undefined); // visitor 2 on the same IP unaffected
  l.stop();
});

test("bots rotating visitor ids are stopped by the per-IP ceiling", () => {
  const l = createVisitorLimiter({ name: "v2", visitor: { capacity: 2, refillPerMinute: 1 }, ip: { capacity: 5, refillPerMinute: 1 } });
  let allowed = 0;
  for (let i = 0; i < 50; i++) if (!vhit(l, "8.8.8.8", uid(i))) allowed += 1;
  assert.equal(allowed, 5);
  l.stop();
});

test("allowlisted IPs bypass; invalid ids fall back to a shared per-IP bucket", () => {
  const l = createVisitorLimiter({ name: "v3", visitor: { capacity: 1, refillPerMinute: 1 }, ip: { capacity: 1, refillPerMinute: 1 }, allowlist: ["7.7.7.7"] });
  for (let i = 0; i < 10; i++) assert.equal(vhit(l, "7.7.7.7", uid(i)), undefined);
  // Missing/invalid ids all share ONE bucket per IP, so forging junk ids gains nothing.
  assert.equal(vhit(l, "6.6.6.6", "short"), undefined);
  assert.equal(vhit(l, "6.6.6.6", "<script>").statusCode, 429);
  assert.equal(vhit(l, "6.6.6.6", undefined).statusCode, 429);
  l.stop();
});

test("IPv6 addresses collapse to their /64; IPv4-mapped become IPv4", () => {
  assert.equal(ipKey("2a02:4780:a:5e11::1"), ipKey("2a02:4780:a:5e11:ffff:1:2:3"));
  assert.notEqual(ipKey("2a02:4780:a:5e11::1"), ipKey("2a02:4780:a:5e12::1"));
  assert.equal(ipKey("::ffff:1.2.3.4"), "1.2.3.4");
  assert.equal(ipKey("1.2.3.4"), "1.2.3.4");
});
