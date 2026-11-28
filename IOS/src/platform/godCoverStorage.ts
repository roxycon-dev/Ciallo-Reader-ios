import type { GodPageRef } from '@core/god/godReaderBinding';
import { decodeBase64ToBytes, probeImageMime } from '@core/parser/imageBytes';
import { getPlatform } from './index';

const coverDirectory = 'god_covers';

function imageBlob(bytes: Uint8Array): Blob {
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: probeImageMime(bytes) ?? '' });
}

/** Online callers use the chapter's authenticated reader loader. */
export async function loadGodCoverPage(page: GodPageRef): Promise<Blob> {
  if (page.remote) throw new Error('请通过阅读器加载在线页面');
  return imageBlob(await getPlatform().fs.readFile(page.source.replace(/^file:\/\//, '')));
}

/** A new filename keeps the old cover usable until its database replacement succeeds. */
export async function writeGodCover(dataUrl: string): Promise<string> {
  if (!/^data:image\/(?:jpeg|png|webp);base64,/i.test(dataUrl)) throw new Error('封面格式不可用');
  const bytes = decodeBase64ToBytes(dataUrl.slice(dataUrl.indexOf(',') + 1));
  if (bytes === null) throw new Error('封面图片不可用');
  const mime = probeImageMime(bytes);
  const extension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : null;
  if (!extension) throw new Error('封面图片不可用');
  return writeCoverFile(bytes, extension);
}

async function writeCoverFile(bytes: Uint8Array, extension: string): Promise<string> {
  const file = `${coverDirectory}/${crypto.randomUUID()}.${extension}`;
  const { fs } = getPlatform();
  if (fs.writeFileAtomic) await fs.writeFileAtomic(file, bytes);
  else await fs.writeFile(file, bytes);
  return file;
}

export async function writeGodAlbumOriginal(blob: Blob): Promise<string> {
  return writeCoverFile(new Uint8Array(await blob.arrayBuffer()), 'source');
}

export async function resolveGodCoverUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  if (/^https?:\/\/|^data:image\//i.test(path)) return path;
  try {
    return URL.createObjectURL(imageBlob(await getPlatform().fs.readFile(path.replace(/^file:\/\//, ''))));
  } catch {
    return null;
  }
}

export function releaseGodCoverUrl(url: string | null): void {
  if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
}

/** Imported archive paths may belong to more than one row. Only remove app-created covers. */
export async function removeOwnedGodCover(path: string | null): Promise<void> {
  if (path && /^god_covers\/[\da-f-]{36}\.(?:jpg|png|webp|source)$/.test(path)) {
    await getPlatform().fs.delete(path).catch(() => {});
  }
}
