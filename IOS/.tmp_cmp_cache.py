import re
page=open(r"src/ui/pages/CacheManagementPage.tsx",encoding="utf8").read()
kt=open(r"../novel-reader/app/src/main/java/com/example/ui/CacheManagementScreen.kt",encoding="utf8").read()
def strs(s):
    # quoted string literals only
    return set(re.findall(r'"([^"\n]*)"', s))
def cjk(v): return any('\u4e00'<=c<='\u9fff' for c in v)
p={v for v in strs(page) if cjk(v)}
k={v for v in strs(kt) if cjk(v)}
out=[]
out.append("PAGE-ONLY (CJK literals not in Kotlin):")
for x in sorted(p-k): out.append("  "+repr(x))
out.append("")
out.append("KT-ONLY (CJK literals not in page):")
for x in sorted(k-p): out.append("  "+repr(x))
open(".tmp_cmp_cache.out.txt","w",encoding="utf8").write("\n".join(out))
