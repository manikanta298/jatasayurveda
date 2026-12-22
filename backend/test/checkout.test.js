process.env.NODE_ENV = "test";
const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeIndianMobile } = require("../utils/phone");
const { createOrder } = require("../validators/schemas");
const { verifyCaptcha } = require("../middleware/verifyCaptcha");

const valid = {
  customerName: "Asha Rao",
  customerEmail: "asha@example.com",
  customerPhone: "98765 43210",
  shippingAddress: { line1: "12 MG Road", city: "Hyderabad", state: "Telangana", pincode: "500001" },
  cartItems: [{ productId: "507f1f77bcf86cd799439011", quantity: 1 }],
  paymentMethod: "icici",
};

test("mobile numbers normalise to +91XXXXXXXXXX", () => {
  assert.equal(normalizeIndianMobile("98765 43210"), "+919876543210");
  assert.equal(normalizeIndianMobile("+91-98765-43210"), "+919876543210");
  assert.equal(normalizeIndianMobile("09876543210"), "+919876543210");
  assert.equal(normalizeIndianMobile("12345"), null);
  assert.equal(normalizeIndianMobile("5876543210"), null); // must start 6-9
});

test("checkout requires name, mobile, email and full address", () => {
  const ok = createOrder.validate(valid, { stripUnknown: true });
  assert.equal(ok.error, undefined);
  assert.equal(ok.value.customerPhone, "+919876543210");

  for (const bad of [
    { ...valid, customerName: "" },
    { ...valid, customerEmail: "nope" },
    { ...valid, customerPhone: "123" },
    { ...valid, shippingAddress: { ...valid.shippingAddress, line1: "" } },
    { ...valid, shippingAddress: { ...valid.shippingAddress, city: "" } },
    { ...valid, shippingAddress: { ...valid.shippingAddress, pincode: "" } },
  ]) {
    assert.ok(createOrder.validate(bad).error, "expected validation error");
  }
});

function run(body) {
  return new Promise((resolve) => verifyCaptcha({ body, ip: "1.2.3.4" }, {}, (err) => resolve(err)));
}

test("captcha: skipped without a secret, enforced with one", async () => {
  delete process.env.TURNSTILE_SECRET_KEY;
  assert.equal(await run({}), undefined);

  process.env.TURNSTILE_SECRET_KEY = "secret";
  const missing = await run({});
  assert.equal(missing.statusCode, 400);

  const realFetch = global.fetch;
  try {
    global.fetch = async () => ({ json: async () => ({ success: false, "error-codes": ["invalid-input-response"] }) });
    assert.equal((await run({ captchaToken: "bad" })).statusCode, 400);

    global.fetch = async () => ({ json: async () => ({ success: true }) });
    assert.equal(await run({ captchaToken: "good" }), undefined);

    global.fetch = async () => { throw new Error("network down"); };
    assert.equal((await run({ captchaToken: "x" })).statusCode, 503); // fails closed
  } finally {
    global.fetch = realFetch;
    delete process.env.TURNSTILE_SECRET_KEY;
  }
});
