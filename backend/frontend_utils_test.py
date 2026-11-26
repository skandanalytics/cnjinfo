import re
def check_sanitization(text):
    if not text or not isinstance(text, str):
        return ""
    trimmed = text.strip()
    if not trimmed:
        return ""
    if re.match(r'^(null|undefined|\[object\s+Object\]|none|n/a)$', trimmed, re.I):
        return ""
    if re.match(r'^([a-zA-Z])\1{3,}$', trimmed, re.I):
        return ""
    if re.search(r'asdf|qwer|zxcv|hjkl|test|placeholder', trimmed, re.I):
        return ""
    return trimmed
