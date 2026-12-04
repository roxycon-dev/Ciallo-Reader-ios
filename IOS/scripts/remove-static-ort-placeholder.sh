#!/bin/bash
# Remove the static onnxruntime placeholder framework from an UNSIGNED staged
# App.app; the real ORT is already linked into the app executable. Anything not
# matching the known placeholder is left intact for the final verifier, and
# archives/signed bundles are never touched.
# Usage: bash scripts/remove-static-ort-placeholder.sh build/ipa-stage/Payload/App.app
set -euo pipefail

usage() { echo "usage: $0 <staged unsigned App.app>" >&2; exit 2; }
die() { printf '\n\033[1;31merror: %s\033[0m\n' "$*" >&2; exit 1; }
skip() { echo "  $*; leaving intact"; exit 0; }

[ "$#" -eq 1 ] || usage
APP="$1"
case "$APP" in *.xcarchive/*) die "refusing .xcarchive: $APP" ;; esac
[ -d "$APP" ] || die "not a directory: $APP"
if [ -e "$APP/_CodeSignature" ] || [ -e "$APP/embedded.mobileprovision" ]; then
  die "refusing signed bundle: $APP"
fi

FW="$APP/Frameworks/onnxruntime.framework"
[ -e "$FW" ] || { echo "  no onnxruntime.framework; nothing to remove"; exit 0; }
[ ! -L "$FW" ] && [ -d "$FW" ] || die "unexpected framework path: $FW"
BIN="$FW/onnxruntime"; PLIST="$FW/Info.plist"

# Exact layout: only Info.plist + onnxruntime, both regular non-symlinks.
n="$(find "$FW" -mindepth 1 -maxdepth 1 -print | wc -l | tr -d ' ')"
[ "$n" = 2 ] || skip "unexpected framework layout"
for f in "$PLIST" "$BIN"; do [ -f "$f" ] && [ ! -L "$f" ] || skip "unexpected framework layout"; done

exe="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$PLIST" 2>/dev/null || true)"
bid="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$PLIST" 2>/dev/null || true)"
[ "$exe" = onnxruntime ] && [ "$bid" = com.microsoft.onnxruntime ] || skip "not the known onnxruntime placeholder"

# arm64 load commands: LC_SYMTAB nsyms=0, LC_ID_DYLIB under swbuild.tmp.
LC="$(xcrun otool -arch arm64 -l "$BIN" 2>/dev/null)" || skip "cannot read load commands"
nsyms="$(printf '%s\n' "$LC" | awk '/cmd LC_SYMTAB/{s=1;next} s&&$1=="cmd"{s=0} s&&$1=="nsyms"{print $2;exit}')"
id="$(printf '%s\n' "$LC" | awk '$1=="cmd"&&$2=="LC_ID_DYLIB"{s=1;next} s&&$1=="name"{sub(/^[[:space:]]*name[[:space:]]+/,"");sub(/[[:space:]]*\(offset [0-9]+\)[[:space:]]*$/,"");print;exit}')"
[ "$nsyms" = 0 ] || skip "placeholder check failed (nsyms=${nsyms:-?})"
case "$id" in /private/var/*/swbuild.tmp.*/*|/var/*/swbuild.tmp.*/*) : ;; *) skip "placeholder check failed (install name=${id:-?})" ;; esac

# No embedded Mach-O may still load or name the framework.
check() {
  deps="$(xcrun otool -L "$1" 2>/dev/null)" || die "cannot read dependencies: $1"
  case "$deps" in *onnxruntime.framework/*) die "still referenced by $1" ;; esac
}
EXEC="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Info.plist" 2>/dev/null || true)"
[ -n "$EXEC" ] && [ -f "$APP/$EXEC" ] || die "missing app executable"
check "$APP/$EXEC"
while IFS= read -r f; do
  [ "$f" = "$BIN" ] && continue
  case "$(file -b "$f" 2>/dev/null || true)" in *Mach-O*) check "$f" ;; esac
done < <(find "$APP/Frameworks" "$APP/PlugIns" -type f 2>/dev/null || true)

rm -f "$PLIST" "$BIN" || die "failed to remove placeholder files"
rmdir "$FW" || die "failed to remove $FW"
echo "  removed redundant onnxruntime placeholder framework"
