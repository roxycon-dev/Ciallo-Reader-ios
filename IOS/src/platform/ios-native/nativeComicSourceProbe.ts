import type { SourceManager } from '@core/source/sourceManager';
import { importedSourceId } from '@core/source/js/importedComicSources';
import { IMPORTED_SOURCE_NETWORK_UNAVAILABLE, parseImportedMediaReference } from '@core/source/js/importedComicSourceNetwork';
import { registerPlugin } from '@capacitor/core';
import type { HttpClient } from '@platform/interfaces';
import { supportsRestrictedSourceHttp } from './capacitorHttpClient';
import {
  inspectImportedComicScripts,
  installImportedComicScripts,
  reloadImportedComicSources,
  uninstallImportedComicScript,
} from '@platform/importedComicSourceRuntime';
import script from '../../../parity/fixtures/comicSourceOffline.js?raw';

export async function probeNativeComicSource(manager: SourceManager, http: HttpClient, nonce: string): Promise<void> {
  const key = `ciallo-native-${nonce}`;
  const id = importedSourceId(key);
  const input = new File([script.replace('ciallo-parity-fixture', key)], 'fixture.js');
  const { candidates } = await inspectImportedComicScripts([input]);
  if (candidates[0]?.definition?.className !== 'ParitySource') throw new Error('Invalid import preview');
  try {
    const installation = await installImportedComicScripts(candidates, new Set([id]));
    if (installation.installed !== 1) throw new Error('Cannot install the local source');
    await manager.unregisterSource(id);
    await reloadImportedComicSources();
    const source = manager.getSource(id);
    if (source === null || source.name !== '对拍漫画书源') throw new Error('Cannot reload the installed script');
    const results = await source.search('fixture');
    if (results.kind !== 'success' || results.data[0]?.title !== 'fixture') {
      throw new Error(results.kind === 'error' ? results.exception.message : 'Unexpected offline worker results');
    }
    const cover = results.data[0]?.cover ?? null;
    if (await supportsRestrictedSourceHttp()) {
      if (cover === null || parseImportedMediaReference(cover)?.url !== 'https://example.com/cover.jpg') {
        throw new Error('The imported cover escaped scoped media handling');
      }
      const fixture = registerPlugin<{ fixture(value: { action: 'restricted-policy' }): Promise<{ validatedTunnels: number }> }>('ReaderHttp');
      const before = await fixture.fixture({ action: 'restricted-policy' });
      const request = await source.search('transport');
      if (request.kind !== 'success' || request.data[0]?.title !== 'transport') {
        throw new Error(request.kind === 'error' ? request.exception.message : 'Restricted public HTTPS was unavailable');
      }
      const after = await fixture.fixture({ action: 'restricted-policy' });
      if (after.validatedTunnels <= before.validatedTunnels) throw new Error('The Worker did not enter the authenticated proxy');
      let denial = '';
      try { await http.request({ url: 'http://127.0.0.1/', restrictedSource: true, timeoutMs: 2000 }); }
      catch (error) { denial = error instanceof Error ? error.message : String(error); }
      if (!denial.includes('公网地址')) throw new Error('The native bridge did not deny the local destination');
      let plaintext = '';
      try { await http.request({ url: 'http://example.com/', headers: { Authorization: 'fixture' }, restrictedSource: true, timeoutMs: 2000 }); }
      catch (error) { plaintext = error instanceof Error ? error.message : String(error); }
      if (!plaintext.includes('非 HTTPS')) throw new Error('The native bridge accepted plaintext credentials');
    } else {
      const blocked = await source.search('transport');
      if (cover !== null || blocked.kind !== 'error' || !blocked.exception.message.includes(IMPORTED_SOURCE_NETWORK_UNAVAILABLE)) {
        throw new Error('Local source attempted to use the unrestricted transport');
      }
    }
  } finally {
    await uninstallImportedComicScript(id);
  }
  await reloadImportedComicSources();
  if (manager.getSource(id) !== null) throw new Error('Deleted source reappeared');
}
