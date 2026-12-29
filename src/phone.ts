/** Numbers Twilio reports for callers without caller ID; they never identify a person. */
const ANONYMOUS = new Set(["+266696687", "+7378742833", "+2562533", "+8566696", "+86282452253"]);

/** Returns an E.164 number, or undefined when the text does not identify a phone. */
export function normalizePhone(raw: string | undefined): string | undefined {
  const text = raw?.trim() ?? "";
  if (!/^\+?[\d\s().-]+$/.test(text)) return undefined;
  const digits = text.replace(/\D/g, "");
  // Venezuelan numbers are usually dictated in local form: 0414 123 4567.
  const phone = /^0\d{10}$/.test(digits) ? `+58${digits.slice(1)}` : `+${digits}`;
  return /^\+[1-9]\d{6,14}$/.test(phone) && !ANONYMOUS.has(phone) ? phone : undefined;
}

export function maskPhone(phone: string): string {
  return `***${phone.slice(-4)}`;
}
