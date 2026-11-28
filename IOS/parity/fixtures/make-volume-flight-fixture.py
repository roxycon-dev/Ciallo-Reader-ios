"""Build `parity/fixtures/volume-flight-parity.epub` — original synthetic fixture.

Run: python parity/fixtures/make-volume-flight-fixture.py
Deterministic (no randomness, no network, no third-party sample data).
"""
from __future__ import annotations

import io
import os
import zipfile
from xml.sax.saxutils import escape

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "volume-flight-parity.epub")

TITLE = "整卷飞行验收"
AUTHOR = "Ciallo 对拍工坊"
LANG = "zh-CN"
UID = "urn:uuid:ciallo-volume-flight-0001"
CH1_TITLE = "第一章 静止的星图"
CH2_TITLE = "第二章 归位的书脊"
CH1_LINE = "书架把这本书端起来的那一刻，封面先离开，整卷随后跟上。"
CH2_LINE = "归位时用的是同一份封面快照，而不是书架上那条随时会失效的地址。"
COVER_CENTER = (232, 178, 58)


def cover_png() -> bytes:
    """180x240 cover art: indigo field, amber disc, two cream rules, thin frame."""
    width, height = 180, 240
    image = Image.new("RGB", (width, height), (27, 42, 74))
    draw = ImageDraw.Draw(image)
    # Amber disc, centred — the spec samples its middle pixel.
    cx, cy, radius = width // 2, 96, 58
    draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=COVER_CENTER)
    # A crescent bitten out of the upper right keeps it from looking like a plain dot.
    # Offset far enough that the sampled centre pixel (90, 96) stays pure amber.
    cut_x, cut_y, cut_r = cx + 34, cy - 30, 40
    draw.ellipse((cut_x - cut_r, cut_y - cut_r, cut_x + cut_r, cut_y + cut_r), fill=(27, 42, 74))
    # Two cream rules below the disc.
    for index, y in enumerate((176, 190)):
        draw.rectangle((34, y, width - 34 - index * 18, y + 4), fill=(238, 231, 214))
    # Thin frame.
    draw.rectangle((10, 10, width - 11, height - 11), outline=(238, 231, 214), width=2)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def xhtml(title: str, line: str) -> str:
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="{LANG}">
<head><title>{escape(title)}</title>
<link rel="stylesheet" href="../styles/book.css"/></head>
<body>
  <h2>{escape(title)}</h2>
  <p>{escape(line)}</p>
  <p>这一句只用于确认阅读器落在正确的章节上。</p>
</body></html>
"""


def main() -> None:
    opf = f"""<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="{LANG}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">{UID}</dc:identifier>
    <dc:title>{escape(TITLE)}</dc:title>
    <dc:creator>{escape(AUTHOR)}</dc:creator>
    <dc:language>{LANG}</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
    <item id="cover-image" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>
"""

    nav = f"""<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="{LANG}">
<head><title>目录</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
      <li><a href="text/ch1.xhtml">{escape(CH1_TITLE)}</a></li>
      <li><a href="text/ch2.xhtml">{escape(CH2_TITLE)}</a></li>
    </ol>
  </nav>
</body></html>
"""

    container = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""

    css = """body { font-family: serif; line-height: 1.7; }
h2 { font-weight: 600; }
"""

    entries: list[tuple[str, bytes, int]] = [
        # `mimetype` must be the first entry and stored uncompressed.
        ("mimetype", b"application/epub+zip", zipfile.ZIP_STORED),
        ("META-INF/container.xml", container.encode("utf-8"), zipfile.ZIP_DEFLATED),
        ("OEBPS/package.opf", opf.encode("utf-8"), zipfile.ZIP_DEFLATED),
        ("OEBPS/nav.xhtml", nav.encode("utf-8"), zipfile.ZIP_DEFLATED),
        ("OEBPS/styles/book.css", css.encode("utf-8"), zipfile.ZIP_DEFLATED),
        ("OEBPS/text/ch1.xhtml", xhtml(CH1_TITLE, CH1_LINE).encode("utf-8"), zipfile.ZIP_DEFLATED),
        ("OEBPS/text/ch2.xhtml", xhtml(CH2_TITLE, CH2_LINE).encode("utf-8"), zipfile.ZIP_DEFLATED),
        ("OEBPS/images/cover.png", cover_png(), zipfile.ZIP_DEFLATED),
    ]

    with zipfile.ZipFile(OUT, "w") as archive:
        for name, data, method in entries:
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = method
            info.external_attr = 0o600 << 16
            archive.writestr(info, data)

    with zipfile.ZipFile(OUT) as archive:
        first = archive.infolist()[0]
        assert first.filename == "mimetype" and first.compress_type == zipfile.ZIP_STORED
        image = Image.open(io.BytesIO(archive.read("OEBPS/images/cover.png")))
        assert image.size == (180, 240), image.size
        assert image.convert("RGB").getpixel((90, 96)) == COVER_CENTER
    print(f"wrote {OUT} ({os.path.getsize(OUT)} bytes)")


if __name__ == "__main__":
    main()
