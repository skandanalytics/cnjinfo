import os
import re

for root, dirs, files in os.walk('frontend/src'):
    for f in files:
        if f.endswith('.jsx') or f.endswith('.js'):
            p = os.path.join(root, f)
            with open(p, 'r', encoding='utf-8', errors='ignore') as fp:
                txt = fp.read()
                if 'useRef' in txt:
                    has_bare = bool(re.search(r'(?<![\.\w])useRef\s*\(', txt))
                    has_react_dot = 'React.useRef' in txt
                    # check import
                    has_import = bool(re.search(r'import\s+.*\{[^}]*\buseRef\b[^}]*\}\s+from\s+[\'"]react[\'"]', txt))
                    print(f"{p}: bare={has_bare}, React.useRef={has_react_dot}, imported={has_import}")
