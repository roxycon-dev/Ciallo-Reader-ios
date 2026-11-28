#!/bin/bash
#
# stage-mangajanai-model.sh —— 把 Android 侧的 MangaJaNai 手机模型装进「生成的 web 载荷」。
#
# 只服务 scripts/build-ipa.sh 的 CIALLO_BUNDLE_MANGAJANAI=1 分支：开发者在自己机器上
# 想验证 iOS 的 MangaJaNai 增强路径时，需要把**完全相同**的 onnx 放进
# dist/comic_enhancement/，Capacitor（cap sync）再把它同步到
# ios/App/App/public/comic_enhancement/janai-span-mobile.onnx —— 正是
# ios/App/App/Plugins/ReaderMangaModelsPlugin.swift 里 janaiBundleFolder 指向的那个
# 路径（public/ 在 pbxproj 里是 folder reference，整棵树原样进 App bundle）。
#
# 为什么单独一个脚本：build-ipa.sh 只有 macOS 能跑（xcodebuild / ditto / codesign），
# 而「取哪个文件、校验什么、写到哪」这段逻辑需要在 Windows 上也能被真实执行和测试。
# 本文件只用 POSIX shell + coreutils，Git Bash / WSL / macOS 都能跑。
#
# 刻意不做的事：
#   · 不联网、不下载 —— 只从本机已存在的 Android checkout 拷贝；
#   · 不执行 git（不 stage / checkout / restore / reset / push），不读 index；
#   · 不写任何被跟踪的目录 —— 只写 dist/（.gitignore 里），public/ 一个字都不碰；
#   · 不装任何东西。
#
# 用法：
#   stage-mangajanai-model.sh --enable 1 --dest <IOS>/dist/comic_enhancement \
#                             [--android-root <Android checkout>]
#   stage-mangajanai-model.sh --enable 0 --dest <IOS>/dist/comic_enhancement
#   stage-mangajanai-model.sh --check <某个 janai-span-mobile.onnx>
#
#   --enable 1   校验源文件后清空目标目录并写入模型 + NOTICE/许可 + PROVENANCE.txt
#   --enable 0   只清空目标目录（默认行为：任何一次出包都从干净的目标开始）
#   --check F    只读校验 F 是否就是钉住的那份字节（大小 + SHA-256）
#
# 退出码：0 成功；1 校验/IO 失败；2 参数错误。
#
set -euo pipefail

MODEL_NAME="janai-span-mobile.onnx"
MODEL_BYTES=1673288
MODEL_SHA256="718b8670ab396a5174e5b4b38f9d3947beaac3afbe9647d494d65925180a2a7b"
ANDROID_COMMIT="a9c3baa4540457888824d46a67454c90a9be9e59"

# 与模型一起进包的文本：只要和这份权重直接相关的两份。ncnn-LICENSE / Anime4K-MIT
# 对应的是别的原生库，MangaJaNai-Full-NOTICE.txt 对应的是本地没装的全量 ESRGAN
# 模型（还顺带写了 ncnn 的 BSD 条款）—— 拷进去都会让人以为包里有那些东西。
ATTRIBUTION_FILES="MangaJaNai-NOTICE.txt MangaJaNai-CC-BY-NC-4.0.txt"

say() { printf '%s\n' "$*"; }
fail() { printf '\033[1;31m失败：%s\033[0m\n' "$*" >&2; exit 1; }

usage() {
  # 只打印文件头的注释块：第 2 行到第一行非注释。加注释不用同步行号。
  awk 'NR > 1 { if (/^#/) { sub(/^# ?/, ""); print } else { exit } }' "$0"
}

# ── 小工具 ────────────────────────────────────────────────────────────────
# 只取前 64 个十六进制字符：shasum / sha256sum / openssl dgst 三种输出的前缀和
# 分隔符都不一样（"abc…  file" / "SHA256(file)= abc…"），直接取哈希本身最稳。
# 管道里没有会提前退出的命令，pipefail 下不会出现 SIGPIPE。
sha256_of() {
  local out
  if command -v shasum >/dev/null 2>&1; then
    out="$(shasum -a 256 "$1")" || return 1
  elif command -v sha256sum >/dev/null 2>&1; then
    out="$(sha256sum "$1")" || return 1
  elif command -v openssl >/dev/null 2>&1; then
    out="$(openssl dgst -sha256 "$1")" || return 1
  else
    return 1
  fi
  printf '%s\n' "$out" | grep -Eoi -m1 '[0-9a-f]{64}' | tr 'A-F' 'a-f'
}

bytes_of() {
  local n
  n="$(wc -c < "$1" 2>/dev/null | tr -d '[:space:]')" || return 1
  [ -n "$n" ] || return 1
  printf '%s' "$n"
}

# 目标目录只允许是 <IOS>/dist/comic_enhancement：dist 在 .gitignore 里，public/ 不是。
#
# 判定方式是把**父目录**解析成物理路径再比，最后一级按名字比 —— 这样
#   · `..`、父级里的符号链接都会被消掉（`dist/../ios/.../public/...` 解析到别处 → 拒）；
#   · 最后一级是符号链接时**不跟进去**，直接拒绝（否则 rm -rf 会顺着链接删到外面）；
#   · 目录还不存在也能比，而且这里不创建任何东西。
resolve_parent() {
  local p="$1" suffix="" parent
  case "$p" in /*) : ;; *) p="$(pwd -P)/$p" ;; esac
  while [ ! -d "$p" ]; do
    parent="$(dirname "$p")"
    if [ "$parent" = "$p" ]; then break; fi
    suffix="/$(basename "$p")$suffix"
    p="$parent"
  done
  if [ -d "$p" ]; then
    printf '%s%s' "$(cd "$p" && pwd -P)" "$suffix"
  else
    printf '%s%s' "$p" "$suffix"
  fi
}

# 成功时把「父目录物理路径 + 末级名字」打到 stdout；不合规就 fail。
resolve_dest() {
  local raw="$1" base
  base="$(basename "$raw")"
  if [ -L "$raw" ]; then fail "目标路径是符号链接，拒绝写入：$raw"; fi
  printf '%s/%s' "$(resolve_parent "$(dirname "$raw")")" "$base"
}

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
IOS_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
DIST_DIR="$IOS_ROOT/dist"
# 同一把尺子量两边：dist 已存在时也取物理路径，这样 `dist` 本身是符号链接时
# 合法目标仍被接受，而不是莫名其妙地报「目标目录必须是 …」。
if [ -d "$DIST_DIR" ]; then DIST_DIR="$(cd "$DIST_DIR" && pwd -P)"; fi
ALLOWED_DEST="$DIST_DIR/comic_enhancement"

# ── 参数 ──────────────────────────────────────────────────────────────────
MODE=""
ENABLE=""
DEST=""
ANDROID_ROOT=""
CHECK_FILE=""

need_value() {
  [ "$#" -ge 2 ] || { printf '参数 %s 缺少取值\n' "$1" >&2; exit 2; }
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --enable)       need_value "$@"; ENABLE="${2:-}"; MODE="${MODE:-stage}"; shift 2 ;;
    --dest)         need_value "$@"; DEST="${2:-}"; shift 2 ;;
    --android-root) need_value "$@"; ANDROID_ROOT="${2:-}"; shift 2 ;;
    --check)        need_value "$@"; CHECK_FILE="${2:-}"; MODE="check"; shift 2 ;;
    -h|--help)      usage; exit 0 ;;
    *)              printf '未知参数：%s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

[ -n "$MODE" ] || { usage >&2; exit 2; }

# ── --check：只读校验任意一份文件 ─────────────────────────────────────────
if [ "$MODE" = "check" ]; then
  f="$CHECK_FILE"
  if [ -L "$f" ]; then fail "不是普通文件（符号链接）：$f"; fi
  [ -f "$f" ] || fail "找不到文件：$f"
  size="$(bytes_of "$f")" || fail "读不出字节数：$f"
  [ "$size" = "$MODEL_BYTES" ] || fail "$f 字节数不符：$size（应为 $MODEL_BYTES）"
  digest="$(sha256_of "$f")" || fail "算不出 SHA-256（缺 shasum / sha256sum / openssl）：$f"
  [ "$digest" = "$MODEL_SHA256" ] || fail "$f SHA-256 不符：$digest（应为 $MODEL_SHA256）"
  say "ok $size $digest"
  exit 0
fi

# ── stage / clean：先做路径与开关校验，再动手 ─────────────────────────────
case "${ENABLE:-}" in
  1) ;;
  0) ;;
  *) fail "--enable 只接受 0 或 1（当前：${ENABLE:-<空>}）" ;;
esac

[ -n "$DEST" ] || DEST="$ALLOWED_DEST"
RESOLVED_DEST="$(resolve_dest "$DEST")"
[ "$RESOLVED_DEST" = "$ALLOWED_DEST" ] || fail "目标目录必须是 $ALLOWED_DEST（当前解析为 $RESOLVED_DEST）；public/ 是跟踪目录，不写"

if [ "$ENABLE" = "0" ]; then
  rm -rf "$ALLOWED_DEST"
  say "  未装载 MangaJaNai 手机模型（CIALLO_BUNDLE_MANGAJANAI 未开），已清空 $ALLOWED_DEST"
  exit 0
fi

# ── 源目录 ────────────────────────────────────────────────────────────────
[ -n "$ANDROID_ROOT" ] || ANDROID_ROOT="$IOS_ROOT/../novel-reader"
[ -d "$ANDROID_ROOT" ] || fail "找不到 Android checkout：$ANDROID_ROOT（用 CIALLO_ANDROID_ROOT 或 --android-root 指定）"
ANDROID_ROOT="$(cd "$ANDROID_ROOT" && pwd -P)"
SOURCE_DIR="$ANDROID_ROOT/app/src/main/assets/comic_enhancement"
[ -d "$SOURCE_DIR" ] || fail "找不到 $SOURCE_DIR（应来自 $ANDROID_COMMIT 的 app/src/main/assets/comic_enhancement）"
SOURCE_DIR="$(cd "$SOURCE_DIR" && pwd -P)"

MODEL="$SOURCE_DIR/$MODEL_NAME"
if [ -L "$MODEL" ]; then fail "源模型是符号链接，拒绝使用：$MODEL"; fi
[ -f "$MODEL" ] || fail "找不到源模型：$MODEL"

SIZE="$(bytes_of "$MODEL")" || fail "读不出源模型字节数：$MODEL"
[ "$SIZE" = "$MODEL_BYTES" ] || fail "源模型字节数不符：$SIZE（应为 $MODEL_BYTES）——不是 $ANDROID_COMMIT 里那份"
SHA="$(sha256_of "$MODEL")" || fail "算不出 SHA-256（缺 shasum / sha256sum / openssl）"
[ "$SHA" = "$MODEL_SHA256" ] || fail "源模型 SHA-256 不符：$SHA（应为 $MODEL_SHA256）"

for f in $ATTRIBUTION_FILES; do
  if [ -L "$SOURCE_DIR/$f" ]; then fail "许可文本是符号链接，拒绝使用：$SOURCE_DIR/$f"; fi
  [ -s "$SOURCE_DIR/$f" ] || fail "缺少许可/署名文本：$SOURCE_DIR/$f"
done

# ── 写入（先生成、后复核，任何一步不符就删掉半成品） ─────────────────────
rm -rf "$ALLOWED_DEST"
mkdir -p "$ALLOWED_DEST"

cp "$MODEL" "$ALLOWED_DEST/$MODEL_NAME" || fail "拷贝失败：$MODEL"
chmod 644 "$ALLOWED_DEST/$MODEL_NAME" 2>/dev/null || true

COPIED_SHA="$(sha256_of "$ALLOWED_DEST/$MODEL_NAME")" || fail "拷贝后算不出 SHA-256"
COPIED_SIZE="$(bytes_of "$ALLOWED_DEST/$MODEL_NAME")" || fail "拷贝后读不出字节数"
if [ "$COPIED_SIZE" != "$MODEL_BYTES" ] || [ "$COPIED_SHA" != "$MODEL_SHA256" ]; then
  rm -rf "$ALLOWED_DEST"
  fail "拷贝后字节不一致（$COPIED_SIZE B / $COPIED_SHA），已删除目标目录"
fi

ATTRIBUTION=""
for f in $ATTRIBUTION_FILES; do
  cp "$SOURCE_DIR/$f" "$ALLOWED_DEST/$f" || fail "拷贝失败：$SOURCE_DIR/$f"
  chmod 644 "$ALLOWED_DEST/$f" 2>/dev/null || true
  [ -s "$ALLOWED_DEST/$f" ] || fail "拷贝后为空：$ALLOWED_DEST/$f"
  ATTRIBUTION="$ATTRIBUTION $f"
done

cat > "$ALLOWED_DEST/PROVENANCE.txt" <<PROVENANCE
MangaJaNai span-mobile model — locally staged payload, not part of the source tree.

source_commit_pin: ${ANDROID_COMMIT}
source_asset:      app/src/main/assets/comic_enhancement/${MODEL_NAME}
bytes:             ${MODEL_BYTES}
sha256:            ${MODEL_SHA256}
staged_by:         IOS/scripts/stage-mangajanai-model.sh (CIALLO_BUNDLE_MANGAJANAI=1)
bundle_path:       public/comic_enhancement/${MODEL_NAME}

The weights are MangaJaNai (CC BY-NC 4.0); see the NOTICE / license files in this
folder, which were copied from the same Android asset directory.
PROVENANCE

say "  已装载 comic_enhancement/$MODEL_NAME（$MODEL_BYTES B / sha256 $MODEL_SHA256）"
say "  署名与许可：$ATTRIBUTION"
