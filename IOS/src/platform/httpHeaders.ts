import { acceptEncodingAction } from '@core/source/networkCalls';
import type { HttpHeader } from './interfaces';

/**
 * JS source scripts frequently use lower-case names. Swift dictionaries have no
 * guaranteed iteration order, so collapse duplicates before calling setValue.
 */
export function requestHeaders(defaults: HttpHeader, supplied: HttpHeader = {}): HttpHeader {
  const fields = new Map<string, [string, string]>();
  for (const [key, value] of [...Object.entries(defaults), ...Object.entries(supplied)]) {
    const name = key.toLowerCase();
    if (name === 'accept-encoding' && acceptEncodingAction(value) === 'remove') {
      fields.delete(name);
      continue;
    }
    fields.set(name, [key, value]);
  }
  return Object.fromEntries(fields.values());
}
