import { useEffect, useRef } from "react";

// Cloudflare Turnstile (free CAPTCHA). Set VITE_TURNSTILE_SITE_KEY to enable.
// The matching secret goes in the backend as TURNSTILE_SECRET_KEY.
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY;
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export const captchaEnabled = Boolean(SITE_KEY);

let scriptPromise = null;
function loadScript() {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = SCRIPT_SRC;
      el.async = true;
      el.onload = resolve;
      el.onerror = () => { scriptPromise = null; reject(new Error("CAPTCHA failed to load")); };
      document.head.appendChild(el);
    });
  }
  return scriptPromise;
}

// onToken(token) fires when solved, onToken("") when it expires or errors.
// Tokens are single-use: bump `resetKey` after every submit attempt to get a fresh one.
export function Captcha({ onToken, resetKey = 0 }) {
  const boxRef = useRef(null);
  const widgetRef = useRef(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    if (!captchaEnabled) return undefined;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !boxRef.current || widgetRef.current !== null) return;
        widgetRef.current = window.turnstile.render(boxRef.current, {
          sitekey: SITE_KEY,
          callback: (t) => onTokenRef.current(t),
          "expired-callback": () => onTokenRef.current(""),
          "error-callback": () => onTokenRef.current(""),
        });
      })
      .catch(() => onTokenRef.current(""));
    return () => {
      cancelled = true;
      if (widgetRef.current !== null && window.turnstile) window.turnstile.remove(widgetRef.current);
      widgetRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (resetKey && widgetRef.current !== null && window.turnstile) window.turnstile.reset(widgetRef.current);
  }, [resetKey]);

  if (!captchaEnabled) return null;
  return <div ref={boxRef} className="min-h-[65px]" />;
}
