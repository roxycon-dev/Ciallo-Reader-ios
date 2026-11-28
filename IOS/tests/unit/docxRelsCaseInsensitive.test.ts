/**
 * DOCX — `word/_rels/document.xml.rels` is read on Android through **jsoup**
 * (`DocxParser.kt:146-153`):
 *
 *     org.jsoup.Jsoup.parse(relXml, "", xmlParser())
 *       .getAllElements().filter { it.normalName().substringAfter(':') == "relationship" }
 *       .forEach { relation ->
 *           val id = relation.attr("Id")
 *           val target = relation.attr("Target")
 *           if (id.isNotBlank() && target.startsWith("media/") &&
 *               !relation.attr("TargetMode").equals("External", true)) rels[id] = target
 *       }
 *
 * `normalName()` is the **lowercased** qualified name and `Attributes.get()` is
 * `getIgnoreCase` (verified on the pinned jsoup 1.18.3), so the tag name, the attribute
 * names AND the `TargetMode` value are all matched case-insensitively. The port matched
 * `/<Relationship\b[^>]*>/g` and built its attribute regexes without the `i` flag, so a
 * `.rels` part written `<relationship id="rId5" target="media/image1.png"/>` produced no
 * `rId → path` entry and the chapter lost its `[IMG:…]` token, while
 * `targetMode="external"` was accepted (Android skips it).
 *
 * The Kotlin is read through `androidReference()`; the fixtures are synthetic ZIPs.
 */
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { importDocx } from '@core/parser/docxParser';
import type { FileSystemApi } from '@platform/interfaces';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/DocxParser.kt'),
  'utf8',
);

/** 2×2 PNG — decodable, so Android's `BitmapFactory.decodeFile` bounds check passes. */
const PNG_2x2 = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8Dwn4GBgYEBAB0fA/1v9AsSAAAAAElFTkSuQmCC',
  ),
  (c) => c.charCodeAt(0),
);

function memoryFs(): FileSystemApi & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    async readFile(path: string) {
      const bytes = files.get(path);
      if (bytes === undefined) throw new Error(`ENOENT ${path}`);
      return bytes;
    },
    async writeFile(path: string, bytes: Uint8Array) {
      files.set(path, bytes);
    },
    async exists(path: string) {
      return files.has(path);
    },
    async delete(path: string) {
      files.delete(path);
    },
    async list() {
      return [...files.keys()];
    },
  } as unknown as FileSystemApi & { files: Map<string, Uint8Array> };
}

interface DocxBook {
  id: number;
  title: string;
  totalChapters: number;
}

function recordingDao() {
  const inserted: Array<Array<{ content: string }>> = [];
  return {
    inserted,
    dao: {
      async insertBook(_book: Omit<DocxBook, 'id'>) {
        return 1;
      },
      async insertChapters(chapters: Array<{ content: string }>) {
        inserted.push(chapters.map((c) => ({ content: c.content })));
      },
      async updateBook() {},
      async deleteBook() {},
    },
  };
}

function documentXml(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <w:body>${body}</w:body>
</w:document>`;
}

function paragraphWithImage(wrapTag: string): string {
  return `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>章一</w:t></w:r></w:p>
<w:p><w:r><w:${wrapTag}>
  <a:blip r:embed="rId5"/>
</w:${wrapTag}></w:r></w:p>
<w:p><w:r><w:t>正文继续</w:t></w:r></w:p>`;
}

function buildDocx(relsXml: string, wrapTag = 'drawing'): Uint8Array {
  return zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(documentXml(paragraphWithImage(wrapTag))),
    'word/_rels/document.xml.rels': strToU8(relsXml),
    'word/media/image1.png': PNG_2x2,
  });
}

const RELS_CANONICAL = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId5" Target="media/image1.png" Type="image/png"/>
</Relationships>`;

const RELS_LOWERCASE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <relationship id="rId5" target="media/image1.png" type="image/png"/>
</Relationships>`;

const RELS_EXTERNAL = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId5" Target="media/image1.png" targetMode="external" Type="image/png"/>
</Relationships>`;

async function importAndCollect(relsXml: string): Promise<string> {
  const fs = memoryFs();
  const { inserted, dao } = recordingDao();
  await importDocx(buildDocx(relsXml), 'a.docx', 'imports/x/a.docx', {
    fs,
    filesDir: 'imports/x',
    bookDao: dao as never,
  });
  return inserted.flat().map((row) => row.content).join('\n');
}

describe('DocxParser — .rels is parsed with jsoup case rules (Kotlin L146-153)', () => {
  it('the Kotlin anchors are normalName()/attr() calls, i.e. case-insensitive', () => {
    expect(KT).toContain('entry.name == "word/_rels/document.xml.rels"');
    expect(KT).toContain('.getAllElements().filter { it.normalName().substringAfter(\':\') == "relationship" }');
    expect(KT).toContain('val id = relation.attr("Id")');
    expect(KT).toContain('val target = relation.attr("Target")');
    expect(KT).toContain('!relation.attr("TargetMode").equals("External", true)');
  });

  it('canonical `.rels` produces an image token', async () => {
    expect(await importAndCollect(RELS_CANONICAL)).toContain('[IMG:');
  });

  it('a lowercase `<relationship id=… target=…>` still produces the image token', async () => {
    expect(await importAndCollect(RELS_LOWERCASE)).toContain('[IMG:');
  });

  it('`targetMode="external"` is skipped, exactly like `TargetMode="External"`', async () => {
    expect(await importAndCollect(RELS_EXTERNAL)).not.toContain('[IMG:');
  });
});
