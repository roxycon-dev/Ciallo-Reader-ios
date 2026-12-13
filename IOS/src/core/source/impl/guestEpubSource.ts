import { throwIfAborted } from '@core/download/abortable';
import type { HttpClient } from '@platform/interfaces';
import { ComicSource } from '../comicSource';
import { createSourceCapabilities } from '../sourceCapabilities';
import { createDownloadInfo } from '../downloadInfo';
import { ParseError, SourceException } from '../sourceException';
import { SourceResult, type SourceResult as Result } from '../sourceResult';
import type { NovelPart } from './novelParts';

export abstract class GuestEpubSource extends ComicSource {
  readonly capabilities = createSourceCapabilities({ supportEbook: true, supportOnlineText: true });

  constructor(protected readonly client: HttpClient) { super(); }

  abstract getNovelParts(chapterId: string, signal?: AbortSignal): Promise<NovelPart[]>;
  protected abstract downloadUrl(id: string): URL;
  abstract getEpubBookId(raw: string): string;

  protected async result<T>(block: () => Promise<T>, signal?: AbortSignal): Promise<Result<T>> {
    try {
      throwIfAborted(signal);
      const data = await block();
      throwIfAborted(signal);
      return SourceResult.Success(data);
    } catch (error) {
      throwIfAborted(signal);
      if (error instanceof Error && error.name === 'AbortError') throw error;
      return SourceResult.Error(error instanceof SourceException ? error : new ParseError(this.name + ' 页面格式异常'));
    }
  }
  override async getChapterText(id: string, signal?: AbortSignal) {
    return this.result(async () => (await this.getNovelParts(id, signal))
      .map((part) => part.kind === 'text' ? part.value : '[插图] ' + part.url).join('\n\n'), signal);
  }
  async getChapterImages() { return SourceResult.Error(new ParseError('请使用小说阅读器')); }
  async getDownloadInfo(id: string) {
    return this.result(async () => createDownloadInfo({
      url: this.downloadUrl(id).href, fileName: id.replace(/[^\w.-]+/g, '_') + '.epub', format: 'epub',
    }));
  }
  async login() { return SourceResult.Success(false); }
  async logout() {}
  async isLoggedIn() { return false; }
}
