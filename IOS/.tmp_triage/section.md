## 2026-11-28 第十一轮（triage / 交接，只读）：三次 tsc、账本矩阵复跑、git 状态重叠、import 断链扫描

> Body in English on request of the requester (this round's journal entry only; the rest of this file stays Chinese).
> Everything below was produced **in this task**, on this machine, on `main` @ `fbffc72`, worktree ~1090 entries dirty.
> Nothing here is copied from an earlier round. Three gates only — `tsc`, `parityLedger`, `parityMatrix`.
> I did **not** run eslint / vitest / vite build / Playwright / xcodebuild, so **no other gate may be called green**.

### 0. Scope and method

| Step | Command | When (local, +08:00) |
|---|---|---|
| 1 | `npx tsc --noEmit` ×3, ~30 s apart | 09:51:03 / 09:51:40 / 09:52:36 |
| 1b | `npx tsc --noEmit --incremental false` (extra confidence run) | 09:55:34 |
| 2 | `node scripts/parityLedger.mjs`, `node scripts/parityMatrix.mjs` (each twice) | 09:52:11, 09:55:41 |
| 3 | `git status --short` snapshots + set algebra | 09:51:30, 09:53:50, 09:57 |
| 4 | custom import/export scan over `src/` (846 files) and `tests/` (665 files) | 09:54 |

Ownership: this round wrote **only** this section. Scratch scripts/outputs live in `.tmp_triage/` (untracked, disposable).

### 1. Gates actually run — verbatim output

```
09:51:03 → 09:51:33   npx tsc --noEmit   exit 0   output: 0 lines
09:51:40 → 09:52:11   npx tsc --noEmit   exit 0   output: 0 lines
09:52:36 → 09:53:04   npx tsc --noEmit   exit 0   output: 0 lines
09:55:34              npx tsc --noEmit --incremental false   exit 0   output: 0 lines
```

`tsconfig.json` has **no** `incremental` / `composite` key (`:37` include = `["src","tests","scripts"]`), so every run is a full
check over src + tests + scripts; the fourth run exists only to rule out a stale `tsconfig.tsbuildinfo` masking errors. It found none.

```
node scripts/parityLedger.mjs        (09:52:11 and 09:55:41 — byte-identical stdout)
files            : 503
physical lines   : 138774
non-blank lines  : 128896
top-level decls  : 2127
port             : 1736   （同名导出 + tests/ 有该符号断言）
named            : 0   （有同名导出，tests/ 无断言 → 不计入 port）
adapt            : 1
gap              : 390
files with gap   : 153
files with named : 0
```

```
node scripts/parityMatrix.mjs        (09:52:36 and 09:55:41 — identical)
rows=503 PORTED=189 EQUIVALENT=161 ADAPTED=0 MISSING=153
```

Both stable across the two runs, and consistent with each other (`189+161+0+153 = 503`; `390` gap decls in `153` gap files).
Against the `gap 0 是假的` baseline recorded earlier today (port 1693 / gap 433; PORTED 173 / EQUIVALENT 145 / MISSING 185):
**port +43, gap −43, MISSING −32**. Direction is right; `gap 390` is still the real backlog.

`git status --short | Measure-Object -Line` → **1093** at 09:51, **1101** at 09:57; every added line is my own scratch file.
Composition at 09:51: `441 M`, `588 ??`, `63 D`, `1 A`. Untracked by area: `src/` 99, `tests/` 303 (261 of them `*.test.ts(x)`),
`scripts/` 50, repo-root temp junk 127.

### 2. Verified clean (by me, in this task)

- **Typecheck.** 4/4 runs exit 0 with zero diagnostics, over `src` + `tests` + `scripts`. No stray error text to quote — there was none.
- **Import graph.** `src/`: 846 files, **0 unresolved relative imports**, **0 imports of a symbol the target does not export**.
  `tests/`: 665 files, 0 missing symbols, 0 real unresolved imports (one literal false positive, see §5).
- **`viewTransitions.ts` → `.tsx` merge is finished, not half-applied.** `src/ui/shared/viewTransitions.ts` is deleted (` D`),
  the `.tsx` is ` M` and carries every export (`bookCoverKey:34`, `withSharedElementTransition:106`, `LocalSharedTransitionScope:247`,
  `SharedTransitionProvider:258`, …). `tests/parity/sourceLayerAndTransitionsParity.test.ts:163-164` asserts exactly this pair of facts.
- **`sourceStorage` ↔ `sourceManager` port assertions are satisfied on disk** (`sourceStorage.ts:66` import, `:102` alias, `:103` bidirectional extends).
- **No tracked file was modified by the two parity scripts.** Snapshot diff before/after their runs shows only my `.tmp_triage_*` files.
  (They do rewrite the tracked `tests/fixtures/parityLedger.json`, which was **already** ` M` before I started — see §7.)

### 3. In-flight areas — exact error text

**There is no error text to report.** All three `tsc` samples and the extra full run are silent, so no file in this tree is
currently mid-rename in a way that breaks the type graph. Transient breakage that would show up as `TS2305 / TS2307 / TS2552`
did not occur in the 09:51–09:53 window, nor at 09:55.

The tree is nevertheless **actively being written to**, by someone other than me:

| Evidence | Detail |
|---|---|
| `.tmp_reader.diff` | appeared in `git status` between 09:51:30 and 09:53:50, gone by 09:57 — created and deleted within ~2 min |
| `.tmp_head_reader.tsx` | present at 09:51:30, **absent** at 09:57 |
| `tests/fixtures/parityLedger.json` | mtime `09:53:37` and `09:55:42` — i.e. another agent re-ran the ledger generator between my runs |
| `src/`, `tests/`, `scripts/` | only `tests/fixtures/parityLedger.json` written in the last 15 min → the concurrent work is mostly **committed-to-worktree edits done earlier**, not live keystrokes |

So: the *risk* of transient `tsc` errors is real and was explicitly expected, but this particular window came back clean.
Anyone re-running after more edits should not treat "was clean at 09:55" as "is clean now".

### 4. Half-applied-rename scan (`git status` × untracked tests)

- **(a) Same path both ` M` and `??`: 0.** Mutually exclusive by definition; verified by exact set intersection, not by eye.
- **(b) All 63 deletions accounted for:** 61 × `tests/reference/android/**/README.md` (directory-index placeholders), 
  `tests/port/data/zzprobe.test.ts` (a `node:sqlite` probe, disposable), and `src/ui/shared/viewTransitions.ts` (completed merge, §2).
  Only the last one is a *module* deletion, and it is not stale.
- **(c) 4 same-basename test pairs, only 1 of them new:**

  | Pair | State | Verdict |
  |---|---|---|
  | `tests/parity/homeShelfParity.test.ts` (new, 299 lines / 7 describe / 16 it) vs `tests/unit/homeShelfParity.test.ts` (tracked, 715 lines / 19 describe / 66 it) | `??` vs tracked-clean | **not** a rename — bodies are complementary (parity = the 9 named `HomeScreen.kt` declarations; unit = drag/drop/selection logic). Naming hazard only |
  | `tests/{port,unit}/comicLoadSupport.test.ts` | both tracked-clean | pre-existing, not from this session |
  | `tests/{port,unit}/comicPageLayout.test.ts` | both tracked-clean | pre-existing |
  | `tests/{port,unit}/comicScrollMetrics.test.ts` | both tracked-clean | pre-existing |

- **(d) The real combination that does exist: 68 brand-new untracked tests assert on the *text* of 80 currently-` M` source files.**
  (Same query at 09:53 returned 67 — the count grew by one while I was still measuring. That drift is itself the finding.)
  These are not broken now (see §2), but they will flip red the moment their target is edited again. Most-asserted targets:
  `src/App.tsx` (8 tests), `src/ui/pages/ReaderPage.tsx` (6), `src/ui/pages/ComicReaderPage.tsx` (4),
  `src/ui/pages/HomePage.tsx` (3), `src/core/ui/designTokens.ts` (3), `src/core/i18n/strings.ts` (3).
  Examples: `tests/parity/readerPanelWiring.test.ts` → `ReaderPage.tsx`; `tests/parity/smallBatch6Parity.test.ts` → `PullOut.tsx`;
  `tests/parity/headerLineMaps.test.ts` → 5 different ` M` files; `tests/parity/privacyAndThemeScreensParity.test.ts` → 5 more.

### 5. Import/export scan (step 4) — real breaks

**Real breaks: 0 in `src/`, 0 in `tests/`.**

Method: parse `import … from './x'`, resolve against `.ts/.tsx/.d.ts/index.*`, then compare the named list against the target's
`export` set (handling `export abstract class`, multi-line `export type { … }`, `export … { a as b } from`, and `export *`).

Worth recording because it is a trap for the next person: **my first-pass scanner reported 54 "missing symbols" and 9 "unresolved
imports" — all 63 were artefacts of the scanner, not of the tree.** The mechanisms:
- `export abstract class BookSource` (`bookSource.ts:23`) — `abstract` not in my keyword list → 11 bogus `BookSource` hits;
- multi-line `export type { HttpClient, HttpHeader, HttpResponse }` (`sourceHttp.ts:29`) / `comicPortTypes.ts:74` → 12 bogus hits;
- `export type { FloatRange } from '@core/comic/comicPanelDesign'` (`comicPanelDesign.tsx:543`) and
  `export type { ComicPreviewLoader, … } from './ComicCropSheet'` (`sheets/index.ts`) → 4 bogus hits;
- one *quoted* import inside a doc comment (`src/core/privacy/privacyWindows.ts:19`) → matched as code;
- all 9 "unresolved" are Vite suffixes (`?raw`, `?url`, `?worker&inline`), which are correct and intentional.
After hardening: `src` unresolved=0 missing=0, `tests` missing=0.

One residual hit is a **string literal, not an import**: `tests/parity/sourceStorageAndResponseParity.test.ts:131` contains
`expect(ts).toContain("import type { SourceStorage as SourceManagerStoragePort } from '../sourceManager';")`.
That is an assertion about another file's text; the asserted text does exist at `src/core/source/storage/sourceStorage.ts:66`,
so the case should pass. Not a defect — recorded so nobody "fixes" the import.

### 6. Prioritised fix list

| # | Pri | Item | Evidence | Action |
|---|---|---|---|---|
| 1 | **P1** | Three handoff docs still assert `gap 0` / `MISSING 0` / `port 2127` as *current* | measured `gap 390` / `MISSING 153` / `port 1736`: `docs/HANDOFF_PROMPT.md:288`, `docs/NEXT_SESSION_PROMPT.md:31,32,42,121,128`, `docs/ANDROID_IOS_UPDATES.md:268,269` | correct the wording or mark them 当轮快照; these are the lines a new agent reads first |
| 2 | **P1** | 61 `tests/reference/android/**/README.md` deleted, uncommitted | they were real directory indexes (`# reader` … `## 内容 - NovelImageFullscreen.kt …`), not empty stubs | confirm intent; if the mirror is meant to be pruned, do it in one explicit commit with a reason, else `git checkout --` them |
| 3 | P2 | `docs/PARITY_MATRIX.md` adapt row prints the number `1` but labels it 手写归类表（当前为空） | generated text vs `adapt: 1` (EdgeVoiceProof) | fix the static label string in `scripts/parityMatrix.mjs` |
| 4 | P2 | 596 untracked files (99 `src/`, 303 `tests/` incl. 261 tests, 50 `scripts/`) are invisible to history | any `git stash` / branch switch loses them | commit by area in reviewable batches, not one 596-file commit |
| 5 | P3 | duplicate test basenames (`homeShelfParity`, `comicLoadSupport`, `comicPageLayout`, `comicScrollMetrics`) | §4(c) — contents are complementary, so no test is being silently shadowed today | rename to disambiguate, or leave with a note; harmless but makes `vitest -t` filtering ambiguous |
| 6 | P3 | repo-root scratch junk: 127 untracked temp entries (`.tmp_*`, `.probe*.cjs`, `*.log`, `json`) | `.tmp_reader.diff` / `.tmp_head_reader.tsx` appeared and vanished during this very task | add to `.gitignore`; `git status`-based accounting (this very triage) is otherwise noisy |

**Nothing on this list is a code defect.** There is no P0: typecheck, the import graph and both parity generators are consistent
right now, at this commit, at 09:55.

### 7. Honest limits of this round

- **Not run, so not green:** eslint, vitest (not even one file), vite build, Playwright, xcodebuild/codesign. `tsc` clean does
  not imply tests pass — the previous round's own notes make the same point (`docxParser` decls counted `port` while the file
  could still be broken at runtime).
- **One unexplained hash change:** `tests/fixtures/parityLedger.json` SHA-256 went `B71357AE… → 93873BF7…` across two of my own
  invocations, but the next two runs were byte-identical (`identical text: True`, 30082 lines each). A concurrent agent wrote the
  file at 09:55:42, so the most likely explanation is *another writer*, not non-determinism — I did not prove which. The gate's
  **stdout** was identical in all runs, so the recorded numbers are trustworthy; the JSON file's byte state is not.
- **Ownership:** the parity generators rewrite a tracked file (`tests/fixtures/parityLedger.json`) as a side effect, so calling them
  "read-only gates" is wrong — consistent with the earlier note that they write files. I did not revert that file; it was already
  modified before I started.
- **Concurrency:** while this ran, at least one other agent was creating/removing files in this tree. A snapshot at 09:55 is a
  snapshot, not a claim about 10:00.
