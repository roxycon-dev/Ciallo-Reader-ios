/**
 * onlineReaderKotlinAnchors.test.ts —— 在线小说阅读器五条契约的**Kotlin 原文锚点**。
 *
 * 这个文件只做一件事：把 Android 侧那几行「不许被 DRY 掉的细节」按原文钉住，
 * 让 `onlineReaderChapterSwitch.test.tsx` / `onlineNovelLoadingNotice.test.tsx` /
 * `onlineNovelListening.test.tsx` 的断言有出处。Kotlin 通过
 * `tests/helpers/androidReference()` 读取（优先 `tests/reference/android` 快照，
 * 回落到 ../novel-reader），不写死绝对路径。
 *
 * 五个锚点（逐条对应任务书）：
 *   ① 换章时旧正文保留、失败不覆盖          → `LibraryViewModel.kt` loadChapterText
 *   ② 500ms 胶囊提示的时机 / 文案 / 重试键   → `NovelReaderScreen.kt:110-120 / 306-335`
 *   ③ canPrevious / canNext 与书头书尾       → `NovelReaderScreen.kt:110-111 / 450-460`
 *   ④ 退出落盘与统计身份                    → `ReadingTimerEffect.kt:91-107` +
 *                                             `MainActivity.kt:2028-2034`
 *   ⑤ 批注桶按 (书, 章) 分桶 + 旧正文不配新批注 → `NovelReaderScreen.kt:127-136` +
 *                                             `ui/reader/OnlineNovelMarks.kt`
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';

function kotlin(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8');
}

const LIBRARY_VM = 'app/src/main/java/com/example/library/LibraryViewModel.kt';
const READER_SCREEN = 'app/src/main/java/com/example/ui/NovelReaderScreen.kt';
const READING_TIMER = 'app/src/main/java/com/example/ui/ReadingTimerEffect.kt';
const MAIN_ACTIVITY = 'app/src/main/java/com/example/MainActivity.kt';
const NOVEL_MARKS = 'app/src/main/java/com/example/ui/reader/OnlineNovelMarks.kt';

describe('① 换章保留旧正文、失败不覆盖（LibraryViewModel.loadChapterText）', () => {
  it('请求发起时只换 requested / loading，page 留到成功分支才换', () => {
    const source = kotlin(LIBRARY_VM);
    const body = source.slice(
      source.indexOf('fun loadChapterText(chapter: ComicChapter)'),
      source.indexOf('private val _aggregateMode'),
    );
    // 挂起态：page = previous.page（旧正文原样）
    expect(body).toContain('page = previous.page');
    expect(body).toContain('requested = chapter');
    // 成功态：整页（chapter + text + direction）一次替换
    expect(body).toContain('page = OnlineNovelPage(chapter, result.data, direction)');
    // 失败态：pending.copy(loading = false, error = …) —— **不带** page 实参，
    // 于是 page 仍是上一次成功的那一章（换行/缩进不参与断言，编码也不参与）。
    const failure = body.slice(body.indexOf('is SourceResult.Error -> {'));
    expect(failure).toContain('_onlineNovelChapter.value = pending.copy(');
    expect(failure).toContain('loading = false,');
    expect(failure).toContain('error = result.exception.message ?:');
    expect(failure).not.toContain('page =');
    // 全书只有一处 `page = OnlineNovelPage` —— 正文只可能在成功分支被替换一次。
    expect(body.split('page = OnlineNovelPage').length - 1).toBe(1);
    // 在途去重：同一章重复点不发第二个请求
    expect(body).toContain(
      'if (previous.loading && previous.requested?.id == chapter.id) return',
    );
  });
});

describe('② 500ms 胶囊提示（NovelReaderScreen 提示分支）', () => {
  const source = kotlin(READER_SCREEN);

  it('延迟 500ms 只在「有已装载正文 + loading」时计时', () => {
    expect(source).toContain(
      'LaunchedEffect(state.requested?.id, state.loading, page != null)',
    );
    expect(source).toContain('if (state.loading && page != null)');
    expect(source).toContain('delay(500)');
  });

  it('显示判据与文案：loading 分支 / error 分支 / 重试键', () => {
    expect(source).toContain('val showNotice = (state.loading && delayedLoading) || state.error != null');
    expect(source).toContain('tr("正在准备章节，当前正文仍可阅读")');
    // 错误态才给重试键（`displayedNotice.second`）
    expect(source).toContain('if (displayedNotice.second)');
    expect(source).toContain('AppIconButton(Icons.Filled.Refresh, tr("重试"), onRetry, enabled = state.error != null');
  });

  it('提示是覆盖层：TopCenter + 68.dp，不推正文', () => {
    expect(source).toContain('Modifier.align(Alignment.TopCenter).statusBarsPadding().padding(top = 68.dp)');
  });
});

describe('③ canPrevious / canNext 与书头书尾', () => {
  const source = kotlin(READER_SCREEN);
  const host = kotlin(MAIN_ACTIVITY);

  it('禁用规则 = 有相邻章 && !loading（换章期间一起禁用）', () => {
    expect(source).toContain('val canPrevious = hasPrevChapter && !state.loading');
    expect(source).toContain('val canNext = hasNextChapter && !state.loading');
  });

  it('两个翻章键始终渲染，到书头 / 书尾只是 enabled=false', () => {
    // 关键：这两行 WenkuPillButton **没有** if 包裹。
    expect(source).toContain('WenkuPillButton("上一章", onPrevious, primary = false, enabled = active && canPrevious,');
    expect(source).toContain('WenkuPillButton("下一章", onNext, primary = false, enabled = active && canNext,');
    expect(source).not.toContain('if (canPrevious)');
    expect(source).not.toContain('if (canNext)');
  });

  it('宿主用「已显示正文的章节」算边界，没有正文时才回落到请求目标', () => {
    expect(host).toContain(
      'val novelChapter = chapterState.page?.chapter ?: chapterState.requested',
    );
    expect(host).toContain('val idx = chapters.indexOfFirst { it.id == novelChapter?.id }');
    expect(host).toContain('hasPrevChapter = idx > 0');
    expect(host).toContain('hasNextChapter = idx >= 0 && idx < chapters.size - 1');
    // 翻章回调用 idx 再核一次边界 —— 书头 / 书尾点不动、也不发请求。
    expect(host).toContain('if (idx > 0) {');
    expect(host).toContain('if (idx >= 0 && idx < chapters.size - 1) {');
  });
});

describe('④ 退出落盘与统计身份', () => {
  it('ReadingTimerEffect 在 onDispose 里补报剩余时长并写一条 ReadingSession', () => {
    const source = kotlin(READING_TIMER);
    expect(source).toContain('Lifecycle.Event.ON_STOP -> {');
    expect(source).toContain('onDispose {');
    expect(source).toContain('endCurrentSession()');
    expect(source).toContain('if (elapsed - lastFlush >= 30L)');
  });

  it('在线小说把阅读时长写进**与本地阅读器同一个** recordTime（书名为身份）', () => {
    const source = kotlin(MAIN_ACTIVITY);
    expect(source).toContain(
      'viewModel.recordTime(seconds, comicBook?.title ?: novelChapter?.title, comicBook)',
    );
    expect(source).toContain('onSessionEnd = { session ->');
    expect(source).toContain('viewModel.addReadingSession(session)');
  });

  it('在线小说的 onBack 只退出路由（进度由目录页的 ComicProgressEntity 决定）', () => {
    const source = kotlin(MAIN_ACTIVITY);
    const route = source.slice(
      source.indexOf('paperComposable("novel_reader_online'),
      source.indexOf('coverGalleryDestination(navController)'),
    );
    expect(route).toContain('onBack = { navController.dismissPaperPage() }');
    // 在线**漫画**退出时才会 force 落一次进度；小说路由里没有 saveComicProgress。
    expect(route).not.toContain('saveComicProgress');
  });
});

describe('⑤ 批注桶 swap：旧正文绝不配新章批注', () => {
  it('桶键 = (listeningBookKey, page.chapter.id)，且随正文身份重建', () => {
    const source = kotlin(READER_SCREEN);
    expect(source).toContain(
      'val markStore = remember(context, listeningBookKey, page?.chapter?.id)',
    );
    expect(source).toContain('OnlineNovelMarks(context, listeningBookKey, page?.chapter?.id.orEmpty())');
    expect(source).toContain('var marks by remember(markStore) { mutableStateOf(markStore.load()) }');
    // 坐标不匹配（正文已换）就整条滤掉 —— 「旧批注不画到新正文上」的第二道闸。
    expect(source).toContain('val visibleMarks = remember(page?.text, marks)');
    expect(source).toContain('text.regionMatches(it.mark.start, it.text, 0, it.text.length)');
  });

  it('选择态也以章 id 为 remember 键（换章即复位）', () => {
    const source = kotlin(READER_SCREEN);
    expect(source).toContain('var selection by remember(page?.chapter?.id)');
  });

  it('OnlineNovelMarks 的桶键带分隔符，章节上限 100，同区间复用 id', () => {
    const source = kotlin(NOVEL_MARKS);
    // `key = SHA-256(book + "\u0000" + chapter)` —— `\u0000` 让「a」+「b」与「ab」+「」不会撞桶。
    expect(source).toContain('(book + "\\u0000" + chapter)');
    expect(source).toContain('MessageDigest.getInstance("SHA-256")');
    expect(source).toContain('take(100)');
    expect(source).toContain('minOf(array.length(), 100)');
    expect(source).toContain('firstOrNull { it.mark.start == start && it.mark.end == end }');
    expect(source).toContain('previous?.id ?: UUID.randomUUID().toString()');
  });
});
