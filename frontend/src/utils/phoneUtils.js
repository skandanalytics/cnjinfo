/**
 * Strip internal synthetic placeholder phones (e.g. NOPHONE_xxx) from UI display.
 */
export const cleanDisplayPhone = (phone) => {
  if (!phone) return '';
  const s = String(phone).trim();
  if (s.toUpperCase().startsWith('NOPHONE')) return '';
  return s;
};
