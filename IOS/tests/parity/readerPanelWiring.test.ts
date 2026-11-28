/**
 * readerPanelWiring.test.ts —— 四个新面板在 `ReaderPage` 的**挂载**（E220 的最后一环）。
 *
 * 上游权威是 `ui/ReaderScreen.kt` 的四个调用点；本文件两边都读：
 *   · Kotlin：断言调用点与实参在原文里；
 *   · iOS：断言面板和回调接线。`reading-flow.spec.ts` 走实际选段与查词路径。
 *
 * 「已移除」这几条是防回归的关键 —— 旧 `TtsBar` / `PlatformTtsController` 若被谁加回来，
 * 会与 `TtsManager` 形成两条互不知情的朗读状态机。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { androidReference } from '../helpers/androidReference';

const ROOT = path.resolve(import.meta.dirname, '../..');

function kotlin(): string {
  return readFileSync(androidReference('app/src/main/java/com/example/ui/ReaderScreen.kt'), 'utf8').replace(/\r/g, '');
}
function page(): string {
  return readFileSync(path.join(ROOT, 'src/ui/pages/ReaderPage.tsx'), 'utf8').replace(/\r/g, '');
}

describe('ReaderScreen.kt 的四个面板调用点（1918 / 1933 / 1939 / 2683）', () => {
  const KT = kotlin();
  const PAGE = page();

  it('听书面板：九个实参逐一对应（L1918-1929）', () => {
    for (const literal of [
      'ReaderListeningPanel(',
      'manager = ttsManager,',
      'state = if (ownsListening) listening else listening.copy(',
      'chapter = listeningChapter,',
      'prefs = prefs,',
      'follow = followListening,',
      'onFollow = { followListening = it; ttsManager.followText = it },',
      'onPlay = { startListening(it) },',
      'onPlayFromReading = { startListening(useReadingPosition = true) },',
      'onDismiss = { showTtsBar = false }',
    ]) {
      expect(KT, `Kotlin 原文应包含 ${literal}`).toContain(literal);
    }
    // iOS 侧：同形挂载
    for (const literal of [
      '<ReaderListeningPanel',
      'manager={listeningPanelManager}',
      'state={',
      'ownsListening',
      'chapter={listeningChapter}',
      'speed={prefs.ttsSpeed}',
      'pitch={prefs.ttsPitch}',
      'follow={followListening}',
      'setFollowListening(next);',
      'setFollowTextOnManager(next);',
      'onPlay={(from) => startListening(from)}',
      'onPlayFromReading={playFromReading}',
      'onDismiss={() => setShowTtsBar(false)}',
    ]) {
      expect(PAGE, `ReaderPage 应包含 ${literal}`).toContain(literal);
    }

    // Kotlin L1922-1925 的 `if (ownsListening) listening else listening.copy(…)`：
    // 非本书会话时把「会话身份 + 播放态」整组抹掉。实现是多行展开的，所以按**字段逐条**断言，
    // 而不是钉一整行字面量 —— 钉字面量会在排版变化时误报，字段逐条才真的锁住语义。
    for (const field of [
      '...listening,',
      'chapter: null,',
      'paragraph: 0,',
      'playing: false,',
      'preparing: false,',
      'buffering: null,',
      'error: null,',
      'finished: false,',
    ]) {
      expect(PAGE, `ReaderPage 的非本书分支应重置 ${field}`).toContain(field);
    }
  });

  it('词典面板：`dictionaryPassage?.let { … }`（L1933）', () => {
    expect(KT).toContain('dictionaryPassage?.let { passage ->');
    expect(KT).toContain('ReaderDictionarySheet(passage, dictionaryWord, onDismiss = { dictionaryPassage = null; dictionaryWord = "" })');
    for (const literal of [
      '{dictionaryPassage !== null ? (',
      '<ReaderDictionarySheet',
      'passage={dictionaryPassage}',
      'initialQuery={dictionaryWord}',
      'setDictionaryPassage(null);',
      'setDictionaryWord("");',
    ]) {
      expect(PAGE, `ReaderPage 应包含 ${literal}`).toContain(literal);
    }
  });

  it('选段面板：`textSelection?.let { … }`（L1936-1948）', () => {
    expect(KT).toContain('textSelection?.let { selected ->');
    expect(KT).toContain('ReaderSelectionSheet(selected, bookTitle, currentChapter?.title.orEmpty(),');
    expect(KT).toContain('onDismiss = { textSelection = null },');
    expect(KT).toContain('onDictionary = { word -> dictionaryWord = word; dictionaryPassage = word },');
    for (const literal of [
      '<ReaderSelectionSheet',
      'selection={activeSelection.selection}',
      'onDictionary={(word) => {',
      'setDictionaryWord(word);',
      'setDictionaryPassage(word);',
    ]) {
      expect(PAGE, `ReaderPage 应包含 ${literal}`).toContain(literal);
    }
  });

  it('竖排正文的调用条件（L2683）与 iOS 侧的竖排模块', () => {
    expect(KT).toContain('VerticalNovelBody(');
    // 竖排正文按 `mode` 切换（Kotlin `mode == "vertical-rl" || mode == "vertical-lr"`）
    const vertical = readFileSync(
      androidReference('app/src/main/java/com/example/ui/reader/VerticalNovelBody.kt'),
      'utf8',
    ).replace(/\r/g, '');
    expect(vertical).toContain('internal fun VerticalNovelBody(');
    // iOS 侧组件与纯逻辑都在，且已挂载进 ReaderPage
    const component = readFileSync(path.join(ROOT, 'src/ui/components/reader/VerticalNovelBody.tsx'), 'utf8');
    expect(component).toContain('export function VerticalNovelBodyView');
    const logic = readFileSync(path.join(ROOT, 'src/ui/reader/verticalNovelBody.ts'), 'utf8');
    expect(logic).toContain('export function verticalDocument');
    expect(logic).toContain('export const VERTICAL_SCRIPT');
    expect(PAGE).toContain('<VerticalNovelBodyView');
  });

  it('竖排朗读高亮的三个前置条件（L1510）', () => {
    // Kotlin：`spoken?.takeIf { isTtsPlaying && followListening && textSelection == null }`
    expect(KT).toContain(
      'val listeningHighlight = spoken?.takeIf { isTtsPlaying && followListening && textSelection == null }',
    );
    // iOS：同一判据（`textSelection` 在 Web 侧是带判定信息的 `activeSelection`）
    expect(PAGE).toContain('const listeningHighlight = isTtsPlaying && followListening && activeSelection === null ? spoken : null;');
    expect(PAGE).toContain('highlight={listeningHighlight?.start ?? null}');
  });
});

describe('旧的简化 TTS 实现已被彻底移除（防两条状态机并存）', () => {
  const PAGE = page();

  it('没有 TtsBar / PlatformTtsController / 旧常量残留', () => {
    expect(PAGE).not.toContain('function TtsBar(');
    expect(PAGE).not.toContain('<TtsBar');
    expect(PAGE).not.toContain('class PlatformTtsController');
    expect(PAGE).not.toContain('platformTtsController');
    expect(PAGE).not.toContain('MAX_SPEECH_INPUT_LENGTH');
    expect(PAGE).not.toContain('TTS_RATE_MIN');
    expect(PAGE).not.toContain('TTS_RATE_MAX');
    // `ReaderTtsController` 端口类型随之不再被 ReaderPage 引用
    expect(PAGE).not.toContain('ReaderTtsController');
  });

  it('朗读状态只来自 TtsManager（唯一状态机）', () => {
    // 单例在模块级缓存、首次渲染才求值（import 无副作用，见 listeningManagers 的注释）
    expect(PAGE).toContain('cachedManagers = { manager: getListeningManager(), panel: getListeningPanelManager() };');
    expect(PAGE).toContain('const { manager: listeningManager, panel: listeningPanelManager } = listeningManagers();');
    expect(PAGE).toContain('const [listening, setListening] = useState<ListeningState>(() => listeningManager.get());');
    expect(PAGE).toContain('useEffect(() => listeningManager.stateFlow.subscribe(setListening), [listeningManager]);');
    // 六个播放动作全部走 manager（Kotlin TtsManager 的同名方法）
    for (const call of [
      'listeningManager.play(',
      'listeningManager.pause()',
      'listeningManager.finishBook()',
      'listeningManager.continueWith(',
      'listeningManager.awaitingChapter(',
      'listeningManager.savedParagraph(',
      'listeningManager.prepare()',
    ]) {
      expect(PAGE, `ReaderPage 应调用 ${call}`).toContain(call);
    }
  });

  it('六个 Kotlin 结构的注释锚点都在（便于日后逐段复核）', () => {
    for (const anchor of [
      'ReaderScreen.kt:1494-1591',
      'L1495-1497',
      'L1498-1504',
      'L1535-1547',
      'L1550-1554',
      'L1556-1567',
      'L1568-1578',
      'L1579-1593',
    ]) {
      expect(PAGE, `ReaderPage 应保留锚点 ${anchor}`).toContain(anchor);
    }
  });
});
