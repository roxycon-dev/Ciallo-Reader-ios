import { setImmediate as settle } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';

import { spokenParagraphs, type ListeningChapter } from '@core/data/listeningChapter';
import { NetworkSpeech } from '@core/data/networkSpeech';
import { TtsManager } from '@core/data/ttsManager';
import type { TtsEngine } from '@platform/interfaces';
import { createMockSpeechClipPlayerPort } from '@platform/web-mock/speechClipPlayer';
import { createMockSpeechSocketPort } from '@platform/web-mock/speechWebSocket';

const first = '第一段。';
const second = '第二段。';
const voice = { name: '小云', language: 'zh-CN', identifier: 'system.zh-CN.test' };
const options = { rate: 1.2, pitch: 0.9, voice: voice.identifier };
const chapter: ListeningChapter = {
  bookKey: 'book', chapterKey: 'chapter', bookTitle: '书名', title: '第一章',
  paragraphs: spokenParagraphs(first),
};

function clip(path: string) {
  return { path, release: vi.fn(async () => undefined) };
}

function harness(withSynthesis = true, duration = 30_000) {
  const synthesizeClip = vi.fn<NonNullable<TtsEngine['synthesizeClip']>>();
  const cancelSynthesis = vi.fn(async () => undefined);
  const speak = vi.fn<TtsEngine['speak']>().mockResolvedValue(undefined);
  const players = createMockSpeechClipPlayerPort(duration);
  const noop = () => undefined;
  const manager = new TtsManager({
    prefs: {
      getString: (key, fallback) => key === 'voice' ? voice.name : fallback,
      getInt: (_, fallback) => fallback,
      getBoolean: (_, fallback) => fallback,
      putString: noop, putInt: noop, putBoolean: noop, remove: noop,
    },
    engine: {
      ...(withSynthesis ? { synthesizeClip, cancelSynthesis } : {}),
      speak, getVoices: async () => [voice], stop: async () => {}, pause: async () => {}, resume: async () => {},
    },
    players,
    network: new NetworkSpeech({
      http: { request: async () => { throw new Error('系统语音不应请求网络'); } },
      webSocket: createMockSpeechSocketPort(),
    }),
    files: { createTemp: async () => '', write: async () => {}, delete: async () => {}, length: async () => 0 },
    focus: { request: () => true, abandon: noop },
    foreground: { start: (session) => { manager.serviceStarted(session); }, stop: noop },
    media: { setPlaying: noop, setMetadata: noop, setHandlers: noop },
    scheduler: { post: noop, cancel: noop },
    diagnostics: { record: noop },
  });
  async function play(target = chapter) {
    await manager.refreshVoices();
    await manager.play(target, null, options.rate, options.pitch);
    // 前台确认、引擎就绪和片段打开均通过 Promise 推进。
    await settle();
  }
  return { manager, play, synthesizeClip, cancelSynthesis, speak, players: players.players };
}

describe('系统朗读：可定位的本地片段', () => {
  it('按播放头前后跳 15 秒，暂停再播恢复到实际毫秒位置，播完只推进一次', async () => {
    const { manager, play, synthesizeClip, speak, players } = harness();
    const initial = clip('file:///tmp/first.caf');
    const resumed = clip('file:///tmp/resumed.caf');
    synthesizeClip.mockResolvedValueOnce(initial).mockResolvedValueOnce(resumed);
    await play();
    expect(synthesizeClip).toHaveBeenCalledWith(first, options);
    expect(players[0]?.sources).toEqual([initial.path]);
    expect(players[0]?.started).toHaveLength(1);
    expect(initial.release).not.toHaveBeenCalled();
    const player = players[0]!;
    player.setPosition(4_250);
    manager.skipSeconds(15);
    manager.skipSeconds(-15);
    expect(player.seeks).toEqual([{ ms: 19_250, mode: 'closest' }, { ms: 4_250, mode: 'closest' }]);

    player.setPosition(7_125);
    manager.pause();
    await settle();
    expect(player.released).toHaveLength(1);
    expect(initial.release).toHaveBeenCalledTimes(1);
    await play();
    expect(players[1]?.sources).toEqual([resumed.path]);
    expect(players[1]?.seeks).toEqual([{ ms: 7_125, mode: 'closest' }]);
    player.complete();
    expect(manager.get()).toMatchObject({ playing: true, finished: false, completion: 0 });
    players[1]!.complete();
    expect(manager.get()).toMatchObject({ finished: true, completion: 1, error: null });
    manager.release();
    await settle();
    expect(resumed.release).toHaveBeenCalledTimes(1);
    expect(speak).not.toHaveBeenCalled();
  });

  it('跨段快进保留超出的秒数，回退从上一段末尾定位', async () => {
    const { manager, play, synthesizeClip, speak, players } = harness();
    const clips = [clip('file:///tmp/a.caf'), clip('file:///tmp/b.caf'), clip('file:///tmp/c.caf')];
    for (const item of clips) synthesizeClip.mockResolvedValueOnce(item);
    await play({ ...chapter, paragraphs: spokenParagraphs(first + '\n' + second) });
    players[0]!.setPosition(22_000);
    manager.skipSeconds(15);
    await settle();
    expect(manager.get().paragraph).toBe(1);
    expect(players[1]?.currentPosition()).toBe(7_000);
    manager.skipSeconds(-15);
    await settle();
    expect(manager.get().paragraph).toBe(0);
    expect(players[2]?.currentPosition()).toBe(22_000);
    expect(synthesizeClip.mock.calls.map(([text]) => text)).toEqual([first, second, first]);
    manager.stop();
    await settle();
    for (const item of clips) expect(item.release).toHaveBeenCalledTimes(1);
    expect(speak).not.toHaveBeenCalled();
  });

  it.each(['无合成接口', '合成失败', '空路径'])('%s 时用同一音色和语速直接朗读', async (mode) => {
    const { manager, play, synthesizeClip, speak, players } = harness(mode !== '无合成接口');
    const empty = clip('');
    if (mode === '合成失败') synthesizeClip.mockRejectedValueOnce(new Error('unavailable'));
    if (mode === '空路径') synthesizeClip.mockResolvedValueOnce(empty);
    await play();
    if (mode !== '无合成接口') expect(synthesizeClip).toHaveBeenCalledTimes(1);
    if (mode === '空路径') expect(empty.release).toHaveBeenCalledTimes(1);
    expect(players).toHaveLength(0);
    expect(speak).toHaveBeenCalledExactlyOnceWith(first, options);
    expect(manager.get()).toMatchObject({ finished: true, completion: 1, buffering: null, error: null });
    manager.release();
  });

  it('合成失败后本次连续朗读直接使用已安装音色，不逐段重复超时', async () => {
    const { manager, play, synthesizeClip, speak } = harness();
    synthesizeClip.mockRejectedValueOnce(new Error('voice cannot render a file'));
    await play({ ...chapter, paragraphs: spokenParagraphs(first + '\n' + second) });
    expect(synthesizeClip).toHaveBeenCalledTimes(1);
    expect(speak.mock.calls.map(([text]) => text)).toEqual([first, second]);
    manager.release();
  });

  it('文件打开后时长无效，先关闭播放器并释放文件，回退到直接朗读', async () => {
    const { manager, play, synthesizeClip, speak, players } = harness(true, 0);
    const broken = clip('cache/reader-speech/system-broken.wav');
    synthesizeClip.mockResolvedValueOnce(broken);
    await play();
    expect(players[0]?.started).toHaveLength(0);
    expect(players[0]?.released).toHaveLength(1);
    expect(broken.release).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledExactlyOnceWith(first, options);
    expect(manager.get()).toMatchObject({ finished: true, completion: 1, buffering: null, error: null });
    manager.release();
  });

  it('暂停取消正在合成的请求，迟到的拒绝不能唤醒直接朗读', async () => {
    const { manager, play, synthesizeClip, cancelSynthesis, speak, players } = harness();
    let reject!: (error: Error) => void;
    synthesizeClip.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await play();
    expect(synthesizeClip).toHaveBeenCalledWith(first, options);
    manager.pause();
    expect(cancelSynthesis).toHaveBeenCalledTimes(1);
    reject(new Error('cancelled'));
    await settle();
    expect(speak).not.toHaveBeenCalled();
    expect(players).toHaveLength(0);
    expect(manager.get()).toMatchObject({ playing: false, finished: false, buffering: null, error: null });
    manager.release();
  });

  it('换段后旧合成才返回：只释放旧文件，不打断新段，也不触发直接朗读', async () => {
    const { manager, play, synthesizeClip, speak, players } = harness();
    const stale = clip('file:///tmp/stale.caf');
    const current = clip('file:///tmp/current.caf');
    let resolve!: (value: typeof stale) => void;
    synthesizeClip.mockReturnValueOnce(new Promise((done) => { resolve = done; })).mockResolvedValueOnce(current);
    await play({ ...chapter, paragraphs: spokenParagraphs(first + '\n' + second) });
    expect(synthesizeClip).toHaveBeenCalledWith(first, options);
    manager.seek(1);
    await settle();
    expect(players[0]?.sources).toEqual([current.path]);
    resolve(stale);
    await settle();
    expect(stale.release).toHaveBeenCalledTimes(1);
    expect(current.release).not.toHaveBeenCalled();
    expect(players).toHaveLength(1);
    expect(players[0]?.released).toHaveLength(0);
    expect(manager.get()).toMatchObject({ paragraph: 1, playing: true, buffering: null, error: null });
    expect(speak).not.toHaveBeenCalled();
    manager.release();
  });
});
