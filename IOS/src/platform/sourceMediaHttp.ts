import { parseImportedMediaReference } from '@core/source/js/importedComicSourceNetwork';
import type { HttpClient, HttpRequest, HttpResponse } from './interfaces';

/** Imported references are resolved here, before bytes enter a view, decoder or disk cache. */
export function requestSourceMedia(http: HttpClient, request: HttpRequest): Promise<HttpResponse> {
  const media = parseImportedMediaReference(request.url);
  if (media === null) return http.request(request);
  return http.request({
    ...request,
    url: media.url,
    restrictedSource: true,
    maxResponseBytes: Math.min(request.maxResponseBytes ?? Infinity, 32 * 1024 * 1024),
  });
}
