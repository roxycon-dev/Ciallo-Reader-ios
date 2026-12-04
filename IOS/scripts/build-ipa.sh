#!/bin/bash
#
# build-ipa.sh —— 在 macOS 上一条命令产出可安装的 Ciallo Reader .ipa
#
# 为什么需要 macOS：IPA 里是 arm64 Mach-O 二进制 + Swift + onnxruntime framework，
# 只有 Xcode 的 iOS SDK（clang / swiftc / actool / ibtool / codesign）能生成。
# Windows 与 Linux 上没有这条工具链，只能做「web 产物 + 工程同步」这一步（见
# scripts/pack-ios-bundle.mjs），真正的编译必须回到 macOS。
#
# 用法（在 IOS/ 目录下）：
#   ./scripts/build-ipa.sh                    # 未签名 IPA（默认），给 Sideloadly / AltStore 重签用
#   ./scripts/build-ipa.sh --device           # 本机 Xcode 已登录 Apple ID，自动签名，能直接装到自己设备
#   ./scripts/build-ipa.sh --manual           # 手动签名（CI 用）：需 CIALLO_TEAM_ID + CIALLO_PROFILE_UUID
#   ./scripts/build-ipa.sh --debug            # Debug 配置（带 Web 调试、体积更大）
#
# 可选：把 MangaJaNai 手机模型装进这一份 IPA（开发者本机验证增强路径用）
#   CIALLO_BUNDLE_MANGAJANAI=1 ./scripts/build-ipa.sh
#     从同级 Android checkout 的 app/src/main/assets/comic_enhancement 取
#     janai-span-mobile.onnx（1,673,288 B，sha256 718b8670…a2a7b，pin a9c3baa4），
#     连同 MangaJaNai-NOTICE.txt 与 CC BY-NC 4.0 全文一起只写进**生成的 web 载荷**
#     （dist/ → cap sync 后的 ios/App/App/public/），Capacitor 因此能以
#     public/comic_enhancement/janai-span-mobile.onnx 提供给
#     ReaderMangaModelsPlugin.swift。默认（不设）= 清掉该目录，包体不含模型。
#   CIALLO_ANDROID_ROOT=/path/to/novel-reader   指定另一个 Android checkout。
#   取源、校验字节与 SHA-256、写盘与复核都由 scripts/stage-mangajanai-model.sh 完成；
#   本脚本只决定「在 build:web 之后、cap sync 之前」这个时机，并在同步后复验。
#   不联网、不装包、不发布，也不读/写任何被跟踪的资源目录（dist 与 ios/App/App/public
#   都在 .gitignore 里），不执行任何 git 命令。
#
# 手动签名需要的环境变量：
#   CIALLO_TEAM_ID         10 位 Apple Team ID
#   CIALLO_PROFILE_UUID    provisioning profile 的 UUID（security cms -D -i xx.mobileprovision 里的 UUID）
#   CIALLO_SIGNING_IDENTITY  可选，默认 "Apple Development"
#
# 产物：
#   build/ipa/CialloReader-<版本>-<构建号>-<签名方式>.ipa
#
set -euo pipefail

MODE="unsigned"
CONFIG="Release"
for arg in "$@"; do
  case "$arg" in
    --unsigned) MODE="unsigned" ;;
    --device)   MODE="device" ;;
    --manual)   MODE="manual" ;;
    --debug)    CONFIG="Debug" ;;
    -h|--help)
      # 只打印文件头的注释块（从第 2 行到第一行非注释），加注释不用同步行号
      awk 'NR > 1 { if (/^#/) { sub(/^# ?/, ""); print } else { exit } }' "$0"
      exit 0
      ;;
    *)
      echo "未知参数：${arg}（用 --help 看用法）" >&2
      exit 2
      ;;
  esac
done

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
PROJECT="$ROOT/ios/App/App.xcodeproj"
BUILD_DIR="$ROOT/build"
DERIVED="$BUILD_DIR/DerivedData"
ARCHIVE="$BUILD_DIR/App.xcarchive"
IPA_DIR="$BUILD_DIR/ipa"

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m失败：%s\033[0m\n' "$*" >&2; exit 1; }

# ── 0. 前置检查 ────────────────────────────────────────────────────────────
step "检查工具链"
[ "$(uname -s)" = "Darwin" ] || fail "本脚本必须在 macOS 上跑（IPA 需要 Xcode 的 iOS SDK）。当前系统：$(uname -s)"
command -v xcodebuild >/dev/null 2>&1 || fail "找不到 xcodebuild：请安装 Xcode 并执行 sudo xcode-select -s /Applications/Xcode.app"
command -v node >/dev/null 2>&1 || fail "找不到 node：请安装 Node 22+（package.json 的 engines 要求 >=22）"
[ -d "$PROJECT" ] || fail "找不到 $PROJECT"

# `xcodebuild -version | head -n1` 在 `set -o pipefail` 下有 SIGPIPE 风险：
# head 读完第一行就关管道，xcodebuild 拿到 141，整条命令替换返回 141 → set -e 退出。
# 用 sed 读完整流就没有这个问题。
XCODE_VERSION="$(xcodebuild -version 2>/dev/null | sed -n '1p' || true)"
echo "  $XCODE_VERSION"
echo "  node $(node -v) / npm $(npm -v)"
case "$XCODE_VERSION" in
  *"Xcode 26."*) : ;;
  *"Xcode 2"[7-9]"."*) : ;;
  *) fail "Capacitor 8 需要 Xcode 26 或更新版本，当前 $XCODE_VERSION" ;;
esac

# 版本号从工程读，并先与 Android 只读 pin 的 manifest 交叉核对：manifest 是唯一
# 权威来源，pbxproj 里的 MARKETING_VERSION / CURRENT_PROJECT_VERSION 由
# scripts/sync-ios-version.mjs 从 androidVersion / androidVersionCode 同步。
# 这里只读不写 —— 打包过程不会偷偷改原生工程；不一致就停在出包之前。
node "$ROOT/scripts/sync-ios-version.mjs" --check \
  || fail "pbxproj 版本号与 tests/reference/android/manifest.json 不一致（见上）；先跑 node scripts/sync-ios-version.mjs"

# `|| true`：`set -o pipefail` 下 grep 无匹配会让整条命令替换返回非 0，
# 那样下面自己的 `|| fail` 就永远走不到，用户只会看到脚本无声退出。
MARKETING_VERSION="$(grep -m1 'MARKETING_VERSION = ' "$PROJECT/project.pbxproj" | tr -dc '0-9.' || true)"
BUILD_NUMBER="$(grep -m1 'CURRENT_PROJECT_VERSION = ' "$PROJECT/project.pbxproj" | tr -dc '0-9' || true)"
[ -n "$MARKETING_VERSION" ] || fail "读不到 MARKETING_VERSION"
[ -n "$BUILD_NUMBER" ] || fail "读不到 CURRENT_PROJECT_VERSION"
echo "  版本：$MARKETING_VERSION ($BUILD_NUMBER)，配置：${CONFIG}，模式：${MODE}"

# 可选装载开关：只接受未设 / 空 / 0 / 1。写成 "true" 或 "yes" 这种「看着像开」
# 的值直接报错，而不是悄悄当成关闭 —— 否则开发者以为模型进包了，装到设备上却
# 只看到「MangaJaNai 模型缺失或校验失败」。放在工具链检查之后：参数打错时
# 先让人看到真正的原因（比如不在 macOS 上），而不是被这条掩盖。
BUNDLE_MANGAJANAI="${CIALLO_BUNDLE_MANGAJANAI:-0}"
case "$BUNDLE_MANGAJANAI" in
  0|1) : ;;
  *) fail "CIALLO_BUNDLE_MANGAJANAI 只接受 0 或 1（当前：${BUNDLE_MANGAJANAI}）" ;;
esac

# ── 1. Web 产物 + Capacitor 同步 ───────────────────────────────────────────
step "构建 web 产物"
if [ ! -d node_modules ]; then
  echo "  node_modules 缺失，先 npm ci"
  npm ci
fi
npm run build:web

# ── 1b. 可选的 MangaJaNai 手机模型 ────────────────────────────────────────
# 时机是唯一正确的：build:web 已经重写 dist/（上一步会清掉上一次残留），
# 而 cap sync 会把 dist/ 整棵拷进 ios/App/App/public/ 并先删掉旧 public/。
# 所以在两者之间写 dist/comic_enhancement/ 才会进包 —— 这也是为什么不能直接
# 往 ios/App/App/public/ 里放：cap sync 会先 remove 再 copy。
#
# 默认（未设或 =0）：清空 dist/comic_enhancement，保证「默认零模型」不是靠
# 「上一次没跑过」来维持的。开启（=1）：校验字节数与 SHA-256 后写入。
# 两件事都在 scripts/stage-mangajanai-model.sh 里，本脚本只传开关和目标目录。
STAGER="$ROOT/scripts/stage-mangajanai-model.sh"
[ -f "$STAGER" ] || fail "找不到 $STAGER"
if [ "$BUNDLE_MANGAJANAI" = "1" ]; then
  step "装载 MangaJaNai 手机模型（CIALLO_BUNDLE_MANGAJANAI=1）"
  # 用 bash 显式调用：跨平台传输（zip）会丢可执行位，chmod 之后也不保证。
  bash "$STAGER" --enable 1 --dest "$ROOT/dist/comic_enhancement" \
    --android-root "${CIALLO_ANDROID_ROOT:-$ROOT/../novel-reader}" \
    || fail "装载 MangaJaNai 模型失败（见上面的原因）"
else
  step "MangaJaNai 手机模型：不装载（默认）"
  bash "$STAGER" --enable 0 --dest "$ROOT/dist/comic_enhancement" \
    || fail "清理 dist/comic_enhancement 失败"
fi

step "同步到 iOS 工程（dist → ios/App/App/public + Package.swift）"
npx cap sync ios

# 同步后确认 public/index.html 指向的入口脚本真的存在（cap sync 静默失败时
# 真机是白屏，很难查）。
ENTRY="$(grep -o 'src="/assets/[^"]*\.js"' ios/App/App/public/index.html | head -n1 | sed 's/.*"\(.*\)"/\1/' || true)"
[ -n "$ENTRY" ] || fail "index.html 里找不到入口脚本"
[ -f "ios/App/App/public$ENTRY" ] || fail "index.html 指向的 $ENTRY 不在 public/ 里"

# 模型进了 dist/ 却停在 public/ 外面（例如上面某步被跳过）时，Xcode 里
# `public` 是 folder reference，缺文件不会报错，只会在运行时抛「模型缺失或校验失败」。
# 所以同步后按**真实 bundle 路径**复验一次：既要存在、也要是自己那份字节。
BUNDLED_DIR="ios/App/App/public/comic_enhancement"
BUNDLED_MODEL="ios/App/App/public/comic_enhancement/janai-span-mobile.onnx"
if [ "$BUNDLE_MANGAJANAI" = "1" ]; then
  [ -f "$BUNDLED_MODEL" ] || fail "同步后缺失 ${BUNDLED_MODEL}（cap sync 没把 dist/comic_enhancement 带过来）"
  # 复验用的是 stager 的 --check，它比的是**钉死的字节数 + SHA-256**，不是「文件存在」。
  bash "$STAGER" --check "$BUNDLED_MODEL" >/dev/null \
    || fail "同步后的 $BUNDLED_MODEL 字节不对（$STAGER --check 失败）"
  # 署名/许可是 CC BY-NC 4.0 的硬要求：只带上权重而漏掉 NOTICE 等于不合规发布。
  for f in MangaJaNai-NOTICE.txt MangaJaNai-CC-BY-NC-4.0.txt PROVENANCE.txt; do
    [ -s "$BUNDLED_DIR/$f" ] || fail "同步后缺失署名文件 $BUNDLED_DIR/${f}（CC BY-NC 4.0 要求随权重一起分发）"
  done
  echo "  public/comic_enhancement/janai-span-mobile.onnx：1,673,288 B，sha256 已复核"
else
  [ ! -e "$BUNDLED_MODEL" ] || fail "未开启 CIALLO_BUNDLE_MANGAJANAI，但 $BUNDLED_MODEL 仍在包里"
  # 只看一个文件名不够：目录里残留别的 .onnx（改名、旧 pin、Full 模型）同样是「默认零模型」
  # 被破坏。目录不存在 = 干净；存在就必须是空的。
  if [ -d "$BUNDLED_DIR" ]; then
    leftovers="$(ls -A "$BUNDLED_DIR" 2>/dev/null || true)"
    [ -z "$leftovers" ] || fail "未开启 CIALLO_BUNDLE_MANGAJANAI，但 $BUNDLED_DIR 仍有残留：$(printf '%s' "$leftovers" | tr '\n' ' ')"
  fi
fi

# ── 2. 解析 SPM 依赖 ──────────────────────────────────────────────────────
step "解析 Swift Package 依赖"
# capacitor-swift-pm 从 GitHub 拉；onnxruntime-swift-package-manager 源码已 vendor
# 到本地（微软原仓库已下架），SPM 只需从官方 CDN 下 ~52 MB 二进制。第一次要几分钟。
xcodebuild -resolvePackageDependencies \
  -project "$PROJECT" \
  -scheme App \
  -clonedSourcePackagesDirPath "$BUILD_DIR/SourcePackages" \
  | tail -n 20

mkdir -p "$IPA_DIR"

# ── 3. 归档 ────────────────────────────────────────────────────────────────
step "归档（xcodebuild archive）"
rm -rf "$ARCHIVE"

case "$MODE" in
  unsigned)
    # 不签名归档：Xcode 仍然完整编译、嵌入 framework，只是跳过 codesign。
    # CODE_SIGN_STYLE=Manual 是为了绕开 pbxproj 里
    #   CODE_SIGN_STYLE = "$(CIALLO_CODE_SIGN_STYLE)"
    # 在 release.xcconfig 未定义该变量时展开成空串的告警。
    xcodebuild archive \
      -project "$PROJECT" \
      -scheme App \
      -configuration "$CONFIG" \
      -sdk iphoneos \
      -destination 'generic/platform=iOS' \
      -derivedDataPath "$DERIVED" \
      -archivePath "$ARCHIVE" \
      -clonedSourcePackagesDirPath "$BUILD_DIR/SourcePackages" \
      CODE_SIGNING_ALLOWED=NO \
      CODE_SIGNING_REQUIRED=NO \
      CODE_SIGN_IDENTITY="" \
      EXPANDED_CODE_SIGN_IDENTITY="" \
      CODE_SIGN_STYLE=Manual \
      DEVELOPMENT_TEAM="" \
      PROVISIONING_PROFILE_SPECIFIER="" \
      | tail -n 40
    ;;
  device)
    TEAM="${CIALLO_TEAM_ID:-}"
    [ -n "$TEAM" ] || fail "--device 需要 CIALLO_TEAM_ID（Team ID 在 developer.apple.com → Membership 里）"
    xcodebuild archive \
      -project "$PROJECT" \
      -scheme App \
      -configuration "$CONFIG" \
      -sdk iphoneos \
      -destination 'generic/platform=iOS' \
      -derivedDataPath "$DERIVED" \
      -archivePath "$ARCHIVE" \
      -clonedSourcePackagesDirPath "$BUILD_DIR/SourcePackages" \
      -allowProvisioningUpdates \
      CODE_SIGN_STYLE=Automatic \
      DEVELOPMENT_TEAM="$TEAM" \
      | tail -n 40
    ;;
  manual)
    TEAM="${CIALLO_TEAM_ID:-}"
    UUID="${CIALLO_PROFILE_UUID:-}"
    IDENTITY="${CIALLO_SIGNING_IDENTITY:-Apple Development}"
    [ -n "$TEAM" ] || fail "--manual 需要 CIALLO_TEAM_ID"
    [ -n "$UUID" ] || fail "--manual 需要 CIALLO_PROFILE_UUID"
    xcodebuild archive \
      -project "$PROJECT" \
      -scheme App \
      -configuration "$CONFIG" \
      -sdk iphoneos \
      -destination 'generic/platform=iOS' \
      -derivedDataPath "$DERIVED" \
      -archivePath "$ARCHIVE" \
      -clonedSourcePackagesDirPath "$BUILD_DIR/SourcePackages" \
      CODE_SIGN_STYLE=Manual \
      DEVELOPMENT_TEAM="$TEAM" \
      CODE_SIGN_IDENTITY="$IDENTITY" \
      PROVISIONING_PROFILE_SPECIFIER="" \
      | tail -n 40
    ;;
esac

APP_PATH="$ARCHIVE/Products/Applications/App.app"
[ -d "$APP_PATH" ] || fail "归档里没有 App.app：$APP_PATH"

# ── 4. 打包 IPA ────────────────────────────────────────────────────────────
step "打包 IPA"
STAGE="$BUILD_DIR/ipa-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE/Payload"
# ditto 而不是 cp -R：framework 里有 symlink（Versions/Current），cp -R 会把它们
# 展开成实体文件，IPA 体积翻倍且签名后校验不过。
ditto "$APP_PATH" "$STAGE/Payload/App.app"

# 未签名分支把 Info.plist 里的证书占位清掉，避免装到设备上被
# "The executable was signed with invalid entitlements" 拒绝后难以定位。
if [ "$MODE" = "unsigned" ]; then
  /usr/libexec/PlistBuddy -c "Delete :CFBundleSignature" "$STAGE/Payload/App.app/Info.plist" 2>/dev/null || true

  # SPM 的 onnxruntime binary target 会留下一个静态占位 framework；真正的
  # ORT 已静态链进主二进制。只在 staging 的 Payload 副本上删，archive 和
  # 已签名导出保持原样。
  ORT_REMOVER="$ROOT/scripts/remove-static-ort-placeholder.sh"
  [ -f "$ORT_REMOVER" ] || fail "找不到 $ORT_REMOVER"
  bash "$ORT_REMOVER" "$STAGE/Payload/App.app" \
    || fail "移除 onnxruntime 静态占位失败（见上面的原因）"
fi

OUT="$IPA_DIR/CialloReader-${MARKETING_VERSION}-${BUILD_NUMBER}-${MODE}.ipa"
rm -f "$OUT"
(
  cd "$STAGE"
  # -y 保留符号链接；-X 不带 macOS 扩展属性（否则 IPA 里混进 __MACOSX）；
  # -r 递归；-q 安静
  zip -qryX "$OUT" Payload
)

# 未签名分支在这里就校验 IPA 里的 Mach-O：失败时只删掉本次刚产出的 $OUT，
# 保留 archive/stage 供排查，并立刻中止 —— 不在 build/ipa/ 里留一个坏包。
if [ "$MODE" = "unsigned" ]; then
  python3 "$ROOT/scripts/verify-ipa-machos.py" "$OUT" \
    || { rm -f "$OUT"; fail "IPA Mach-O 校验失败：已删除本次产物 $OUT"; }
fi

# ── 5. 已签名分支额外导出一次（拿到正式 IPA 结构 + 可选的 thinned 版本）──────
if [ "$MODE" != "unsigned" ]; then
  step "导出已签名 IPA（xcodebuild -exportArchive）"
  EXPORT_DIR="$BUILD_DIR/ipa-export"
  OPTS="$BUILD_DIR/export-options.plist"
  rm -rf "$EXPORT_DIR"
  mkdir -p "$EXPORT_DIR"
  # `set -e` 下不能写 `[ cond ] && X=…`：条件为假时整行返回 1 会直接中止脚本。
  if [ "$MODE" = "manual" ]; then METHOD="debugging"; else METHOD="development"; fi
  cat > "$OPTS" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>${METHOD}</string>
  <key>signingStyle</key><string>$([ "$MODE" = "manual" ] && echo manual || echo automatic)</string>
  <key>teamID</key><string>${CIALLO_TEAM_ID:-}</string>
  <key>signingCertificate</key><string>${CIALLO_SIGNING_IDENTITY:-Apple Development}</string>
  <key>stripSwiftSymbols</key><true/>
  <key>compileBitcode</key><false/>
  <key>destination</key><string>export</string>
</dict>
</plist>
PLIST
  if [ "$MODE" = "manual" ]; then
    /usr/libexec/PlistBuddy -c "Add :provisioningProfiles dict" "$OPTS" 2>/dev/null || true
    /usr/libexec/PlistBuddy -c "Add :provisioningProfiles:com.aistudio.ciallo.reader string ${CIALLO_PROFILE_UUID}" "$OPTS"
  fi
  xcodebuild -exportArchive \
    -archivePath "$ARCHIVE" \
    -exportOptionsPlist "$OPTS" \
    -exportPath "$EXPORT_DIR" \
    -allowProvisioningUpdates \
    | tail -n 30
  if [ -f "$EXPORT_DIR/App.ipa" ]; then
    mv "$EXPORT_DIR/App.ipa" "$IPA_DIR/CialloReader-${MARKETING_VERSION}-${BUILD_NUMBER}-signed.ipa"
  fi
fi

# ── 6. 结果 ────────────────────────────────────────────────────────────────
step "完成"
ls -lh "$IPA_DIR"
echo
for f in "$IPA_DIR"/*.ipa; do
  [ -f "$f" ] || continue
  printf '  %s\n    sha256 %s\n' "$(basename "$f")" "$(shasum -a 256 "$f" | cut -d' ' -f1)"
done

if [ "$BUNDLE_MANGAJANAI" = "1" ]; then
  echo
  echo "  本次包内含 public/comic_enhancement/janai-span-mobile.onnx（本机 Android 拷贝，未发布）"
fi

cat <<'NOTE'

安装方式：
  · unsigned.ipa —— 未签名，先重签再装：
      Sideloadly      把 ipa 拖进去，填 Apple ID，直接装到自己设备（免费账号 7 天有效）
      AltStore / SideStore  同上，可自动续签
      TrollStore      仅限支持的系统版本，可永久安装
  · signed.ipa —— 已用你的开发证书签名，用 `xcrun devicectl device install app`
      或 Xcode → Window → Devices and Simulators 拖进去即可
NOTE
