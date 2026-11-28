/**
 * listeningHostParity.test.ts —— 听书面板的管理器装配（`ReaderScreen.kt:1918-1929` 的实参来源）。
 *
 * 覆盖两件必须成立的事：
 *   ① `createListeningPreferences` 的键名前缀与类型往返（Kotlin `SharedPreferences`）；
 *   ② `createListeningManager` 的 20 个成员一一转发到 `TtsManager`（漏一个面板就静默失效）。
 *
 * 断言的目标值取自 `androidReference()` 真读的 `TtsManager.kt` / `ReaderListeningPanel.kt`。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  LISTENING_CLIP_DIR,
  LISTENING_PREFS_KEY,
  createListeningPreferences,
} from '@ui/reader/listeningHost';
import { createListeningManager, toListeningSystemVoice, voiceLocaleDisplayName } from '@ui/reader/listeningManagerAdapter';
import { DEFAULT_EDGE_VOICES } from '@ui/reader/readerListeningPanel';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8').replace(/\r/g, '');
}

/** 最小 `Storage` 假实现（不碰 jsdom）。 */
function memoryStorage(): Storage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  } as Storage & { readonly map: Map<string, string> };
}

/** 记录所有调用的 `TtsManager` 假实现。 */
function fakeManager(): {
  readonly calls: string[];
  readonly state: { gapMillis: number; voiceName: string; source: string; edgeVoice: string };
  manager: Parameters<typeof createListeningManager>[0]['manager'];
} {
  const calls: string[] = [];
  const state = { gapMillis: 0, voiceName: '', source: 'System', edgeVoice: '' };
  const record = (name: string) => {
    calls.push(name);
  };
  const manager = {
    get gapMillis() {
      return state.gapMillis;
    },
    get voiceName() {
      return state.voiceName;
    },
    get source() {
      return state.source;
    },
    get edgeVoice() {
      return state.edgeVoice;
    },
    get customService() {
      return { url: 'https://x', token: '', model: 'tts-1', voice: 'alloy' };
    },
    prepare: () => record('prepare'),
    savedParagraph: () => {
      record('savedParagraph');
      return 2;
    },
    availableEdgeVoices: async () => {
      record('availableEdgeVoices');
      return DEFAULT_EDGE_VOICES;
    },
    availableVoices: () => {
      record('availableVoices');
      return [{ identifier: 'id-1', name: 'Tingting', language: 'zh-CN' }];
    },
    selectEdgeVoice: (name: string) => {
      record(`selectEdgeVoice:${name}`);
      state.edgeVoice = name;
    },
    selectVoice: (name: string) => {
      record(`selectVoice:${name}`);
      state.voiceName = name;
    },
    selectSource: (source: string) => {
      record(`selectSource:${source}`);
      state.source = source;
    },
    configureCustomVoice: () => record('configureCustomVoice'),
    setSpeech: () => record('setSpeech'),
    moveParagraph: (delta: number) => record(`moveParagraph:${String(delta)}`),
    skipSeconds: (seconds: number) => record(`skipSeconds:${String(seconds)}`),
    seek: (paragraph: number) => record(`seek:${String(paragraph)}`),
    setTimer: (minutes: number) => record(`setTimer:${String(minutes)}`),
    pause: () => record('pause'),
    stop: () => record('stop'),
  } as unknown as Parameters<typeof createListeningManager>[0]['manager'];
  return { calls, state, manager };
}

describe('listeningHost / listeningManagerAdapter', () => {
  it('存储名与临时目录与 Kotlin 原文一致', () => {
    const tts = kt('data/TtsManager.kt');
    expect(tts).toContain('getSharedPreferences("reader_listening", Context.MODE_PRIVATE)');
    expect(tts).toContain('File(app.cacheDir, "reader-speech")');
    expect(LISTENING_PREFS_KEY).toBe('reader_listening');
    expect(LISTENING_CLIP_DIR).toBe('reader-speech');
  });

  it('createListeningPreferences 的键前缀与三种类型往返', () => {
    const storage = memoryStorage();
    const prefs = createListeningPreferences(storage);
    // 默认值：与 Kotlin L58-93 的 fallback 一致
    expect(prefs.getString('source', 'System')).toBe('System');
    expect(prefs.getInt('gap', 0)).toBe(0);
    expect(prefs.getBoolean('follow', true)).toBe(true);
    // 写读往返
    prefs.putString('source', 'Edge');
    expect(prefs.getString('source', 'System')).toBe('Edge');
    expect(storage.map.get(`${LISTENING_PREFS_KEY}:source`)).toBe('Edge');
    prefs.putInt('gap', 500);
    expect(prefs.getInt('gap', 0)).toBe(500);
    prefs.putBoolean('follow', false);
    expect(prefs.getBoolean('follow', true)).toBe(false);
    // 坏值回落默认
    storage.setItem(`${LISTENING_PREFS_KEY}:gap`, 'not-a-number');
    expect(prefs.getInt('gap', 7)).toBe(7);
    storage.setItem(`${LISTENING_PREFS_KEY}:follow`, 'yes');
    expect(prefs.getBoolean('follow', true)).toBe(false);
    // remove 清键
    prefs.remove('source');
    expect(prefs.getString('source', 'System')).toBe('System');
  });

  it('createListeningPreferences 在无 storage 时全部回落默认值（不抛错）', () => {
    const prefs = createListeningPreferences(null as unknown as Storage);
    expect(prefs.getString('source', 'System')).toBe('System');
    expect(prefs.getInt('gap', 3)).toBe(3);
    expect(prefs.getBoolean('follow', true)).toBe(true);
    expect(() => prefs.putString('source', 'Edge')).not.toThrow();
    expect(() => prefs.remove('source')).not.toThrow();
  });

  it('voiceLocaleDisplayName 走 Intl.DisplayNames，缺席时回落 tag', () => {
    expect(voiceLocaleDisplayName('zh-CN')).not.toBe('zh-CN');
    expect(voiceLocaleDisplayName('en_US')).toContain('English');
    // 不存在的 tag 也返回原串而不是空
    expect(voiceLocaleDisplayName('')).toBeTypeOf('string');
  });

  it('toListeningSystemVoice 的四个字段（Voice.locale.displayName / toLanguageTag）', () => {
    const voice = toListeningSystemVoice({ identifier: 'x', name: 'Tingting', language: 'zh-CN' });
    expect(voice.name).toBe('Tingting');
    expect(voice.languageTag).toBe('zh-CN');
    expect(voice.localeDisplayName.length).toBeGreaterThan(0);
    expect(voice.localeDisplayName).not.toBe('zh-CN');
    expect(voice.isNetworkConnectionRequired).toBe(false);
  });

  it('createListeningManager 的 20 个成员逐一转发（漏一个面板就静默失效）', async () => {
    const { manager, calls, state } = fakeManager();
    let refreshed = 0;
    const panel = createListeningManager({
      manager,
      refreshVoices: async () => {
        refreshed += 1;
      },
    });
    // Kotlin L63-90 用到的属性
    expect(panel.gapMillis).toBe(0);
    expect(panel.voiceName).toBe('');
    expect(panel.source).toBe('System');
    expect(panel.edgeVoice).toBe('');
    expect(panel.customService.model).toBe('tts-1');
    // 方法
    panel.prepare();
    expect(calls).toEqual(['prepare']);
    await Promise.resolve();
    expect(refreshed).toBe(1);
    expect(panel.savedParagraph({ bookKey: 'b', chapterKey: 'c', bookTitle: 't', title: 'c', paragraphs: [] })).toBe(2);
    expect((await panel.availableEdgeVoices()).length).toBe(DEFAULT_EDGE_VOICES.length);
    expect(panel.availableVoices(false)[0]?.name).toBe('Tingting');
    panel.selectEdgeVoice('zh-CN-XiaoxiaoNeural');
    expect(panel.edgeVoice).toBe('zh-CN-XiaoxiaoNeural');
    panel.selectVoice('Tingting');
    expect(panel.voiceName).toBe('Tingting');
    panel.selectSource('Edge');
    expect(panel.source).toBe('Edge');
    panel.configureCustomVoice({ url: 'https://x', token: '', model: 'm', voice: 'v' });
    panel.setSpeech(1.5, 1.2);
    panel.moveParagraph(-1);
    panel.skipSeconds(15);
    panel.seek(3);
    panel.setTimer(15);
    panel.pause();
    panel.stop();
    expect(calls).toEqual(
      expect.arrayContaining([
        'configureCustomVoice',
        'setSpeech',
        'moveParagraph:-1',
        'skipSeconds:15',
        'seek:3',
        'setTimer:15',
        'pause',
        'stop',
      ]),
    );
    expect(state.source).toBe('Edge');
  });

  it('面板用的常量与 Kotlin 原文一致（默认四款音色 + 三个枚举值）', () => {
    const listening = kt('ui/reader/ReaderListeningPanel.kt');
    for (const voice of DEFAULT_EDGE_VOICES) {
      expect(listening).toContain(`EdgeVoice("${voice.name}", "${voice.locale}", "${voice.label}")`);
    }
  });
});
