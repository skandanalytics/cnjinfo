import re


def normalize_phone(raw):
    """Return the phone in E.164 form. Bare 10-digit numbers starting 6-9 are treated as Indian (+91).

    Rejects alphabets, internal spaces, hyphens, parentheses, negative signs, and scientific notation.
    Raises ValueError for anything that is not a valid phone number.
    """
    s = str(raw if raw is not None else "").strip()
    if not s or any(ch.isspace() for ch in s):
        raise ValueError("Enter a valid phone number.")
    if s.startswith("+"):
        digits = s[1:]
        if digits.isascii() and digits.isdigit() and 8 <= len(digits) <= 15 and digits[0] != "0":
            return "+" + digits
        raise ValueError("Enter a valid phone number.")
    if s.isascii() and s.isdigit():
        if len(s) == 10 and s[0] in "6789":
            return "+91" + s
        if len(s) == 12 and s.startswith("91") and s[2] in "6789":
            return "+" + s
    raise ValueError("Enter a valid phone number.")


def clean_display_phone(phone):
    """Strip internal synthetic placeholder phones (e.g. NOPHONE_xxx) from display/API payloads."""
    if not phone:
        return ""
    s = str(phone).strip()
    if s.upper().startswith("NOPHONE"):
        return ""
    return s
