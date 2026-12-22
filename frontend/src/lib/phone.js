// Mirrors backend/utils/phone.js: returns "+91XXXXXXXXXX" or null.
export function normalizeIndianMobile(input) {
  let digits = String(input ?? "").replace(/[\s\-().]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

// "+919876543210" -> "+91 98765 43210"
export function formatMobile(e164) {
  const m = /^\+91(\d{5})(\d{5})$/.exec(String(e164 ?? ""));
  return m ? `+91 ${m[1]} ${m[2]}` : String(e164 ?? "");
}
