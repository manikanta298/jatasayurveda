const asyncHandler = require("express-async-handler");
const { OAuth2Client } = require("google-auth-library");
const ApiError = require("../utils/ApiError");
const { sendSuccess } = require("../utils/ApiResponse");
const Customer = require("../models/Customer");
const {
  signCustomerToken,
  setCustomerAuthCookie,
  clearCustomerAuthCookie,
} = require("../utils/customerToken");

const googleClient = process.env.GOOGLE_CLIENT_ID ? new OAuth2Client(process.env.GOOGLE_CLIENT_ID) : null;
const ADDRESS_FIELDS = ["line1", "line2", "city", "state", "postalCode", "country"];

function publicCustomer(customer) {
  return {
    id: customer._id,
    name: customer.name,
    email: customer.email,
    emailVerified: Boolean(customer.emailVerified),
    avatarUrl: customer.avatarUrl || null,
    address: customer.address || {},
    location: customer.location || {},
    addresses: (customer.addresses?.length ? customer.addresses : (customer.address?.line1 ? [{
      _id: "legacy-address",
      label: "Home",
      ...customer.address.toObject?.() || customer.address,
      isDefault: true,
    }] : [])).slice(0, 3).map((a) => ({
      id: a._id,
      label: a.label || "Address",
      line1: a.line1 || "", line2: a.line2 || "", city: a.city || "", state: a.state || "",
      postalCode: a.postalCode || "", country: a.country || "India", isDefault: Boolean(a.isDefault),
    })),
    devices: (customer.devices || []).map((d) => ({ label: d.label, lastUsedAt: d.lastUsedAt })),
  };
}

function clientIp(req) {
  return req.ip || req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "";
}

const login = asyncHandler(async (req, res) => {
  const { email, password, rememberMe } = req.body;
  if (!email || !password) throw new ApiError(400, "Email and password are required");

  const normalizedEmail = String(email).toLowerCase().trim();
  const customer = await Customer.findOne({ email: normalizedEmail }).select("+passwordHash");
  if (!customer || !customer.isActive || !(await customer.comparePassword(password))) {
    throw new ApiError(401, "Invalid email or password");
  }

  customer.recordDevice(req.headers["user-agent"], clientIp(req));
  customer.lastLoginAt = new Date();
  await customer.save();

  const token = signCustomerToken(customer._id, Boolean(rememberMe), customer.tokenVersion);
  setCustomerAuthCookie(res, token, req, Boolean(rememberMe));
  return sendSuccess(res, 200, { customer: publicCustomer(customer), token });
});

const googleLogin = asyncHandler(async (req, res) => {
  if (!googleClient) {
    throw new ApiError(503, "Google sign-in is not configured. Set GOOGLE_CLIENT_ID on the backend.");
  }
  const { credential } = req.body;
  if (!credential) throw new ApiError(400, "Missing Google credential");

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: process.env.GOOGLE_CLIENT_ID });
    payload = ticket.getPayload();
  } catch {
    throw new ApiError(401, "Google sign-in verification failed");
  }
  if (!payload?.email_verified) throw new ApiError(401, "Google account email is not verified");

  const normalizedEmail = payload.email.toLowerCase().trim();
  let customer = await Customer.findOne({ $or: [{ googleId: payload.sub }, { email: normalizedEmail }] });

  if (!customer) {
    customer = await Customer.create({
      name: payload.name || normalizedEmail.split("@")[0],
      email: normalizedEmail,
      googleId: payload.sub,
      avatarUrl: payload.picture,
    });
  } else {
    if (!customer.isActive) throw new ApiError(401, "This account has been deactivated");
    if (!customer.googleId) customer.googleId = payload.sub;
    if (!customer.avatarUrl && payload.picture) customer.avatarUrl = payload.picture;
  }

  customer.recordDevice(req.headers["user-agent"], clientIp(req));
  customer.lastLoginAt = new Date();
  await customer.save();

  const token = signCustomerToken(customer._id, true, customer.tokenVersion);
  setCustomerAuthCookie(res, token, req, true);
  return sendSuccess(res, 200, { customer: publicCustomer(customer), token });
});

const logout = asyncHandler(async (req, res) => {
  clearCustomerAuthCookie(res, req);
  return sendSuccess(res, 200, { loggedOut: true });
});

const me = asyncHandler(async (req, res) => {
  return sendSuccess(res, 200, publicCustomer(req.customer));
});

const updateProfile = asyncHandler(async (req, res) => {
  const { name, address, addresses, location } = req.body;
  const customer = req.customer;

  if (name !== undefined) {
    if (!String(name).trim()) throw new ApiError(400, "Name cannot be empty");
    customer.name = String(name).trim();
  }

  if (Array.isArray(addresses)) {
    if (addresses.length > 3) throw new ApiError(400, "You can save up to 3 addresses");
    const normalized = addresses.map((a, index) => {
      if (!a || typeof a !== "object") throw new ApiError(400, `Invalid address ${index + 1}`);
      const out = { label: String(a.label || `Address ${index + 1}`).trim() };
      for (const field of ADDRESS_FIELDS) out[field] = String(a[field] ?? "").trim();
      if (!out.line1 || !out.city || !out.state || !out.postalCode || !out.country) {
        throw new ApiError(400, `Address ${index + 1} is incomplete`);
      }
      out.isDefault = Boolean(a.isDefault);
      return out;
    });
    if (normalized.length && !normalized.some((a) => a.isDefault)) normalized[0].isDefault = true;
    let seenDefault = false;
    normalized.forEach((a) => {
      if (a.isDefault && seenDefault) a.isDefault = false;
      if (a.isDefault) seenDefault = true;
    });
    customer.addresses = normalized;
    const d = normalized.find((a) => a.isDefault);
    if (d) customer.address = { line1:d.line1, line2:d.line2, city:d.city, state:d.state, postalCode:d.postalCode, country:d.country };
  } else if (address && typeof address === "object") {
    customer.address = customer.address || {};
    for (const field of ADDRESS_FIELDS) {
      if (address[field] !== undefined) customer.address[field] = String(address[field]).trim();
    }
  }

  if (location && typeof location === "object") {
    const lat = Number(location.lat);
    const lng = Number(location.lng);
    customer.location = {
      lat: Number.isFinite(lat) ? lat : customer.location?.lat,
      lng: Number.isFinite(lng) ? lng : customer.location?.lng,
      formattedAddress: location.formattedAddress !== undefined
        ? String(location.formattedAddress).trim()
        : customer.location?.formattedAddress || "",
      placeId: location.placeId !== undefined
        ? String(location.placeId).trim()
        : customer.location?.placeId || "",
    };
  }

  if ((!customer.addresses || customer.addresses.length === 0) && customer.address?.line1) {
    customer.addresses = [{ ...customer.address.toObject?.() || customer.address, label: "Home", isDefault: true }];
  }

  await customer.save();
  return sendSuccess(res, 200, publicCustomer(customer));
});

module.exports = { login, googleLogin, logout, me, updateProfile };
