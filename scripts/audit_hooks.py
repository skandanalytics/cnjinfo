import os
import re
import json

HOOKS = ['useRef', 'useState', 'useEffect', 'useMemo', 'useCallback', 'useContext']

frontend_dir = os.path.join(os.getcwd(), 'frontend', 'src')
issues = []

for root, dirs, files in os.walk(frontend_dir):
    for f in files:
        if f.endswith('.jsx') or f.endswith('.js'):
            filepath = os.path.join(root, f)
            with open(filepath, 'r', encoding='utf-8', errors='ignore') as fp:
                content = fp.read()
            
            # Find all import statements from 'react'
            react_imports = re.findall(r"import\s+(?:React,\s*)?\{([^}]+)\}\s+from\s+['\"]react['\"]", content)
            imported_react_tokens = set()
            for imp in react_imports:
                for token in imp.split(','):
                    imported_react_tokens.add(token.strip())
            
            star_react = bool(re.search(r"import\s+\*\s+as\s+React\s+from\s+['\"]react['\"]", content))
            
            for hook in HOOKS:
                # Check for bare usage: hook( not preceded by . (e.g. not React.useRef)
                pattern = r"(?<![\.\w])" + hook + r"\s*\("
                if re.search(pattern, content):
                    # Check if imported or defined locally
                    if hook in imported_react_tokens:
                        continue
                    if re.search(r"(?:const|let|var|function)\s+" + hook + r"\b", content):
                        continue
                    # Missing hook!
                    issues.append({
                        'file': os.path.relpath(filepath, os.getcwd()).replace('\\', '/'),
                        'hook': hook
                    })

print(json.dumps(issues, indent=2))
