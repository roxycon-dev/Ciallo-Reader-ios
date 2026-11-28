"""
给 `scripts/audit-color-mix.mjs` 的白名单加一条：`reader.css` 的 `--rd-reading-glass-ink`。

`ReadingSettingsPanel.kt:86` `LocalReadingGlass provides ReadingGlassStyle(tint, ink)`，
`ink` 的兜底是阅读器自己的 `onSurface`（5 套阅读主题各有值，默认亮色 `#FFFFFF`）。
**不是** App 主题的 `--wenku-ink` —— 阅读器与 App 主题互相独立（与 Android 一致）。
"""
import io
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILE = os.path.join(ROOT, "scripts", "audit-color-mix.mjs")

ANCHOR = "  ['comicChapters.css::.cc-check', '同 .cache-detail__check'],"
ADDITION = (
    "  ['reader.css::.rd-sheet--settings', "
    "'ReadingSettingsPanel.kt:86 LocalReadingGlass(ink) → 阅读器自有 onSurface 兜底 #FFFFFF（与 App 主题独立）'],"
)


def main() -> None:
    with io.open(FILE, "r", encoding="utf-8") as handle:
        text = handle.read()

    if "reader.css::.rd-sheet--settings" in text:
        print("SKIP 白名单条目已存在")
        return

    if ANCHOR not in text:
        raise SystemExit("MISS 未找到锚点")

    text = text.replace(ANCHOR, ANCHOR + "\n" + ADDITION)

    with io.open(FILE, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)
    print("OK   已登记 reader.css 的 --rd-reading-glass-ink")


if __name__ == "__main__":
    main()
