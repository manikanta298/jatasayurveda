const ApiError = require("../utils/ApiError");

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

function isCaptchaEnforced() {
  return Boolean(process.env.TURNSTILE_SECRET_KEY);
}

// Cloudflare Turnstile server-side check. When TURNSTILE_SECRET_KEY is set the
// token is mandatory; when it is not set (e.g. local dev) the check is skipped,
// and server.js logs a warning at startup so this is never silent in production.
async function verifyCaptcha(req, res, next) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return next();

  const token = req.body?.captchaToken;
  if (!token || typeof token !== "string") {
    return next(new ApiError(400, "Please complete the CAPTCHA to place your order."));
  }

  try {
    const body = new URLSearchParams({ secret, response: token });
    if (req.ip) body.set("remoteip", req.ip);
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(5000),
    });
    const result = await response.json();
    if (!result.success) {
      console.warn("[captcha] rejected:", (result["error-codes"] || []).join(","));
      return next(new ApiError(400, "CAPTCHA verification failed. Please try again."));
    }
    return next();
  } catch (err) {
    // Fail closed: if Cloudflare can't be reached we cannot prove the visitor is human.
    console.error("[captcha] verification error:", err.message);
    return next(new ApiError(503, "We couldn't verify the CAPTCHA right now. Please try again in a moment."));
  }
}

module.exports = { verifyCaptcha, isCaptchaEnforced };
