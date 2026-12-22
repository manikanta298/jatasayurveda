import axios from "axios";

const configuredApiUrl = import.meta.env.VITE_API_URL || "https://lightcoral-chicken-920604.hostingersite.com/api/v1";

// Keep production deployments resilient to a Hostinger/Vite environment
// variable that contains only the backend host. The backend routes are mounted
// under /api/v1, so normalize the base URL before Axios creates requests.
function normalizeApiUrl(value) {
  const url = value.trim().replace(/\/+$/, "");

  if (/\/api\/v1$/i.test(url)) {
    return url;
  }

  return `${url}/api/v1`;
}

// Primary authentication remains the httpOnly customer cookie. This short-lived
// in-memory fallback is only used for requests made in the same page session
// immediately after login/register if a reverse proxy/browser refuses the cookie.
let customerAuthToken = "";

export function setCustomerAuthToken(token) {
  customerAuthToken = typeof token === "string" ? token : "";
}

export function clearCustomerAuthToken() {
  customerAuthToken = "";
}

export const api = axios.create({
  baseURL: normalizeApiUrl(configuredApiUrl),
  withCredentials: true, // sends the httpOnly JWT cookie set by customer auth
});

// Anonymous per-browser id so the server's rate limiter can give each visitor their
// own allowance even when many people share one IP (office, college, mobile carrier).
// It is not a credential and carries no personal data.
function getVisitorId() {
  try {
    let id = localStorage.getItem("jata_visitor_id");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("jata_visitor_id", id);
    }
    return id;
  } catch {
    return "";
  }
}

api.interceptors.request.use((config) => {
  const visitorId = getVisitorId();
  if (visitorId) {
    config.headers = config.headers || {};
    config.headers["X-Visitor-Id"] = visitorId;
  }
  if (customerAuthToken) {
    config.headers = config.headers || {};
    if (!config.headers.Authorization) {
      config.headers.Authorization = `Bearer ${customerAuthToken}`;
    }
  }
  return config;
});

// Unwraps our backend's { success, data, meta } envelope and normalizes errors
// to a plain Error with a readable message, so call sites don't need to know
// about the response shape.
api.interceptors.response.use(
  (res) => res,
  (error) => {
    const message = error.response?.data?.message || error.message || "Request failed";
    return Promise.reject(new Error(message));
  }
);

export function unwrap(res) {
  return res.data.data;
}

export function unwrapWithMeta(res) {
  return { data: res.data.data, meta: res.data.meta };
}

export default api;
