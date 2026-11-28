open(my $fh, '<:encoding(UTF-8)', $ARGV[0]) or die $!;
local $/; my $s = <$fh>; close $fh;
my $orig = $s;

# ① 缩放公式：Kotlin minOf(1080f / page.width, 1920f / page.height, 2f)
my $oldScale = '                        let scale = min(2, 2240 / max(bounds.width, bounds.height))';
my $newScale = "                        // Kotlin ComicParser.kt:58 \`val scale = minOf(1080f / page.width, 1920f / page.height, 2f)\`\n"
             . "                        // ——— 三档取最小，逐值对齐，不是 min(2, 长边归一)。\n"
             . "                        let scale = min(1080 / bounds.width, 1920 / bounds.height, 2)";
if (index($s, $oldScale) < 0) { die "scale anchor missing\n"; }
$s =~ s/\Q$oldScale\E/$newScale/;

# ② JPEG 质量 0.9 → 0.85（Kotlin `bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)`）
my $oldQ = 'guard let data = image.jpegData(compressionQuality: 0.9) else';
my $newQ = "// Kotlin ComicParser.kt:66 \`bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)\`\n                        guard let data = image.jpegData(compressionQuality: 0.85) else";
if (index($s, $oldQ) < 0) { die "quality anchor missing\n"; }
$s =~ s/\Q$oldQ\E/$newQ/;

# ③ 页数上限文案：与 Kotlin tr("PDF页数超过安全上限") 一致
my $oldMsg = 'guard document.pageCount > 0, document.pageCount <= 10000 else { call.reject("PDF 页数不在支持范围内"); return }';
my $newMsg = "// Kotlin ComicParser.kt:58 \`require(renderer.pageCount <= 10_000) { tr(\"PDF页数超过安全上限\") }\`\n            guard document.pageCount > 0 else { call.reject(\"PDF 没有可阅读的页面\") }\n            guard document.pageCount <= 10000 else { call.reject(\"PDF页数超过安全上限\"); return }";
if (index($s, $oldMsg) < 0) { die "pages anchor missing\n"; }
$s =~ s/\Q$oldMsg\E/$newMsg/;

open(my $out, '>:encoding(UTF-8)', $ARGV[0]) or die $!;
print $out $s; close $out;
print "swift patched\n";
