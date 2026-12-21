// Normalises an Indian mobile number to "+91XXXXXXXXXX", or returns null if invalid.
// Accepts spaces/dashes/brackets and the common prefixes: +91, 91, 0.
function normalizeIndianMobile(input) {
  let digits = String(input ?? "").replace(/[\s\-().]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

module.exports = { normalizeIndianMobile };
