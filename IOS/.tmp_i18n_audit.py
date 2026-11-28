import re, pathlib
src = pathlib.Path(r"src\ui\pages\CacheManagementPage.tsx").read_text(encoding="utf-8")
strings = pathlib.Path(r"src\core\i18n\strings.ts").read_text(encoding="utf-8")
keys = set(re.findall(r'tr\(\s*\'([^\']+)\'', src)) | set(re.findall(r"tr\(\s*'([^']+)'", src))
missing = [k for k in sorted(keys) if f'"{k}"' not in strings]
print("tr() calls:", len(keys))
print("MISSING from strings.ts:", missing)
spec = pathlib.Path(r"src\ui\pages\SettingsPage.tsx").read_text(encoding="utf-8")
k2 = set(re.findall(r"tr\('([^']+)'\)", spec))
miss2 = [k for k in sorted(k2) if f'"{k}"' not in strings]
print("SettingsPage tr() calls:", len(k2))
print("SettingsPage MISSING:", miss2)
