/**
 * Strip internal synthetic placeholder phones (e.g. NOPHONE_xxx) from UI display.
 */
export const cleanDisplayPhone = (phone) => {
  if (!phone) return '';
  const s = String(phone).trim();
  if (s.toUpperCase().startsWith('NOPHONE')) return '';
  return s;
};

/** Keep numeric characters only, capped at 10 digits. */
export const sanitizePhone10 = (value) => {
  return String(value || '').replace(/\D/g, '').slice(0, 10);
};

/** True when value is exactly 10 numeric digits. */
export const isValidPhone10 = (value) => {
  return /^\d{10}$/.test(String(value || ''));
};

/** For Reset Password "Email or Registered Phone": allows email/username,
 *  or caps numeric-only phone input strictly to 10 digits. */
export const sanitizeResetIdentifier = (value) => {
  const raw = String(value || '');
  if (/[a-zA-Z@]/.test(raw)) {
    return raw;
  }
  return raw.replace(/\D/g, '').slice(0, 10);
};

/** Valid if email format OR exactly 10 numeric digits. */
export const isValidResetIdentifier = (value) => {
  const s = String(value || '').trim();
  if (!s) return false;
  if (s.includes('@')) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
  }
  if (/^\d+$/.test(s)) {
    return isValidPhone10(s);
  }
  return false;
};
