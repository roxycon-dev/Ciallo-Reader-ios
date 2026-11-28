import re, pathlib, json
kt = pathlib.Path(r"IOS\tests\reference\android\app\src\main\java\com\example\data\PreferencesManager.kt").read_text(encoding="utf-8")
ts = pathlib.Path(r"IOS\src\core\settings\settingsRepository.ts").read_text(encoding="utf-8")
pat = re.compile(r"prefs\.(getBoolean|getFloat|getInt|getLong|getString)\(\s*\"([^\"]+)\"\s*(?:,\s*([^)]*))?\)")
kt_entries = {}
for m in pat.finditer(kt):
    fn, key, default = m.group(1), m.group(2), (m.group(3) or "").strip()
    t = {"getBoolean":"boolean","getFloat":"float","getInt":"int","getLong":"long","getString":"string"}[fn]
    kt_entries[key] = [t, default]
# add companion-const backed prefs
for nm, key in [("shelf_uses_3d_view","shelf_uses_3d_view"),("favorites_use_3d_view","favorites_use_3d_view"),("app_language","app_language")]:
    if key not in kt_entries: kt_entries[key] = ["?","?"]
kt_entries["show_adult_sources"] = ["boolean","write-only(true)"]
spec_block = ts.split("export const SETTING_SPECS")[1].split("\n};")[0]
ts_entries = {m.group(1): [m.group(2), m.group(3).strip()] for m in re.finditer(r"(\w+):\s*\{\s*type:\s*'(\w+)',\s*default:\s*([^}]+)\}", spec_block)}
print("kt", len(kt_entries), "ts", len(ts_entries))
print("TS-ONLY:", sorted(set(ts_entries) - set(kt_entries)))
print("KT-ONLY:", sorted(set(kt_entries) - set(ts_entries)))
for k in sorted(set(ts_entries) & set(kt_entries)):
    tsv, ktv = ts_entries[k], kt_entries[k]
    if tsv[0] != ktv[0]:
        print("TYPE MISMATCH", k, "ts", tsv, "kt", ktv)
    else:
        ktd = ktv[1].rstrip('fL').replace('"','')
        try:
            same = abs(float(tsv[1]) - float(ktd)) < 1e-9
        except Exception:
            same = tsv[1] == ktd
        if not same: print("DEFAULT MISMATCH", k, "ts", tsv[1], "kt", ktv[1])
