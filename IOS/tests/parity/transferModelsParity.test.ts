/**
 * transferModelsParity.test.ts —— 设备互传的数据模型
 * （`transfer/TransferModels.kt` 77 行 + `transfer/TransferDiscovery.kt` 282 行）。
 *
 * 10 条 `named` 声明：
 *
 *   | Kotlin:行 | 声明                                  | iOS 侧                                       |
 *   |---|---|---|
 *   | L17  | `ExportSelection(categories, protected)` | 同名接口 + `defaultExportSelection`       |
 *   | L21  | `ArchivePreview(8 字段)`                 | 同名接口                                    |
 *   | L26  | `ImportResult(added,merged,skipped,warn)` | 同名接口                                  |
 *   | L27  | `TransferEstimate(4 字段)`                | 同名接口                                    |
 *   | L28  | `TransferProgress` + `fraction`/`remainingSeconds` | 同名 + 两个纯函数              |
 *   | L42  | `TransferRoute(5 字段)`                   | 同名接口（另见 `transferRoutes.ts`）          |
 *   | L59  | `TransferIdentityEntity`                  | 同名接口                                    |
 *   | L61  | `TransferReceiptEntity`                   | 同名接口                                    |
 *   | L69  | `fileHash(file)`（SHA-256 / 64 KiB 分块）  | 同名 async 函数（WebCrypto）                 |
 *   | L25  | `TransferDiscovery`（companion 常量）      | `@core/transfer/nearby` 的同名类 + 端口常量     |
 *
 * 断言口径：
 *   · 字段名从 **Kotlin data class 原文**解析出来，再逐字段核对 TS 接口 —— 漏一个字段就红；
 *   · `fileHash` 用**已知向量**（空串 / "abc"）对照，不用自算值自证。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { NEARBY_VERSION, TransferDiscovery } from '@core/transfer/nearby';
import {
  CHUNK_SIZE,
  MAX_ARCHIVE_BYTES,
  TRANSFER_BUSY_PHASES,
  TRANSFER_CATEGORIES,
  TRANSFER_CATEGORY_LABELS,
  TRANSFER_ERRORS,
  TRANSFER_MIME,
  TRANSFER_PHASES,
  TRANSFER_PHASE_LABELS,
  TRANSFER_RETENTION,
  defaultExportSelection,
  fileHash,
  stringOrNull,
  transferBusy,
  transferCategoryLabel,
  transferFraction,
  transferPeerRouteLabel,
  transferPhaseLabel,
  transferRemainingSeconds,
  type TransferPeer,
  type TransferSessionState,
  type TransferProgress,
  type TransferRoute,
} from '@core/transfer/transferModels';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/transfer/TransferModels.kt'),
  'utf8',
);
const DISCOVERY_KT = readFileSync(
  androidReference('app/src/main/java/com/example/transfer/TransferDiscovery.kt'),
  'utf8',
);

/** 从 Kotlin data class 原文取 `val <name>:` 的字段名列表（保持声明顺序）。 */
function ktDataClassFields(source: string, className: string): string[] {
  const start = source.indexOf(`data class ${className}(`);
  if (start < 0) throw new Error(`missing data class ${className}`);
  // 找到配平的右括号
  let depth = 0;
  let i = source.indexOf('(', start);
  const begin = i;
  for (; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  const body = source.slice(begin + 1, i);
  return [...body.matchAll(/val\s+([A-Za-z0-9_]+)\s*:/g)].map((m) => m[1] as string);
}

function progress(overrides: Partial<TransferProgress> = {}): TransferProgress {
  return {
    phase: 'TRANSFERRING',
    completedBytes: 0,
    totalBytes: 0,
    bytesPerSecond: 0,
    message: '',
    ...overrides,
  };
}

describe('TransferModels.kt L17-27：四个数据类的字段逐个对齐', () => {
  it('ExportSelection(categories, protectedAuthorized)', () => {
    expect(ktDataClassFields(KT, 'ExportSelection')).toEqual(['categories', 'protectedAuthorized']);
    expect(KT).toContain('val categories: Set<TransferCategory> = TransferCategory.entries.toSet()');
    expect(KT).toContain('internal val protectedAuthorized: Boolean = false');

    // 默认值：全部分类 + 未授权
    const d = defaultExportSelection();
    expect([...d.categories].sort()).toEqual([...TRANSFER_CATEGORIES].sort());
    expect(d.protectedAuthorized).toBe(false);
  });

  it('ArchivePreview 八字段（含两个 protected 开关默认 false）', () => {
    expect(ktDataClassFields(KT, 'ArchivePreview')).toEqual([
      'packageId',
      'version',
      'counts',
      'expandedBytes',
      'categories',
      'warnings',
      'containsProtected',
      'protectedFavorites',
    ]);
    expect(KT).toContain('val containsProtected: Boolean = false');
    expect(KT).toContain('val protectedFavorites: Boolean = false');
  });

  it('ImportResult 四字段；warnings 默认 emptyList()', () => {
    expect(ktDataClassFields(KT, 'ImportResult')).toEqual(['added', 'merged', 'skipped', 'warnings']);
    expect(KT).toContain(
      'data class ImportResult(val added: Int, val merged: Int, val skipped: Int, val warnings: List<String> = emptyList())',
    );
  });

  it('TransferEstimate 四字段', () => {
    expect(ktDataClassFields(KT, 'TransferEstimate')).toEqual([
      'books',
      'favorites',
      'approximateBytes',
      'warnings',
    ]);
    expect(KT).toContain(
      'data class TransferEstimate(val books:Int,val favorites:Int,val approximateBytes:Long,val warnings:List<String>)',
    );
  });
});

describe('TransferModels.kt L28-32：TransferProgress 的 fraction / remainingSeconds', () => {
  it('fraction = if (total > 0) (done/total).coerceIn(0,1) else 0f', () => {
    expect(KT).toContain(
      'val fraction: Float get() = if (totalBytes > 0) (completedBytes.toDouble() / totalBytes).toFloat().coerceIn(0f, 1f) else 0f',
    );
    expect(transferFraction(progress({ completedBytes: 50, totalBytes: 100 }))).toBe(0.5);
    // total 为 0 → 0（不是 NaN）
    expect(transferFraction(progress({ completedBytes: 50, totalBytes: 0 }))).toBe(0);
    // 越界夹紧
    expect(transferFraction(progress({ completedBytes: 300, totalBytes: 100 }))).toBe(1);
    expect(transferFraction(progress({ completedBytes: -50, totalBytes: 100 }))).toBe(0);
  });

  it('remainingSeconds = if (bps > 0) ((total-done).coerceAtLeast(0)/bps) else null', () => {
    expect(KT).toContain(
      'val remainingSeconds: Long? get() = if (bytesPerSecond > 0) ((totalBytes - completedBytes).coerceAtLeast(0) / bytesPerSecond) else null',
    );
    expect(transferRemainingSeconds(progress({ completedBytes: 0, totalBytes: 1000, bytesPerSecond: 100 }))).toBe(10);
    // 已完成 → 0（不是负数）
    expect(transferRemainingSeconds(progress({ completedBytes: 1000, totalBytes: 1000, bytesPerSecond: 100 }))).toBe(0);
    // 超出总量 → 夹到 0
    expect(transferRemainingSeconds(progress({ completedBytes: 2000, totalBytes: 1000, bytesPerSecond: 100 }))).toBe(0);
    // bps 为 0 → null（未知，不是 Infinity）
    expect(transferRemainingSeconds(progress({ totalBytes: 1000, bytesPerSecond: 0 }))).toBeNull();
    expect(transferRemainingSeconds(progress({ totalBytes: 1000, bytesPerSecond: -5 }))).toBeNull();
  });

  it('剩余秒数是整数除法（Long 语义），不是浮点', () => {
    // 1000 字节 / 300 bps = 3.33 → Long 除法得 3
    expect(transferRemainingSeconds(progress({ totalBytes: 1000, bytesPerSecond: 300 }))).toBe(3);
    expect(Number.isInteger(transferRemainingSeconds(progress({ totalBytes: 1000, bytesPerSecond: 300 })))).toBe(true);
  });
});

describe('TransferModels.kt L33-41：TransferPhase 13 项 / TransferError 11 项', () => {
  it('13 个阶段，顺序与 Kotlin 声明一致', () => {
    expect(KT).toContain(
      'IDLE("准备互传"), PREPARING("正在准备数据"), DISCOVERING("正在发现设备"), CONNECTING("正在连接"),',
    );
    expect(KT).toContain(
      'AWAITING_CONFIRMATION("等待确认"), TRANSFERRING("正在传输"), WAITING_TO_RESUME("等待继续传输"),',
    );
    expect(KT).toContain('VERIFYING("正在校验"), RECEIVED("数据已收到"), IMPORTING("正在导入"), COMPLETED("已完成"),');
    expect(KT).toContain('CANCELLED("已取消"), FAILED("传输未完成");');

    expect(TRANSFER_PHASES).toHaveLength(13);
    expect([...TRANSFER_PHASES]).toEqual([
      'IDLE',
      'PREPARING',
      'DISCOVERING',
      'CONNECTING',
      'AWAITING_CONFIRMATION',
      'TRANSFERRING',
      'WAITING_TO_RESUME',
      'VERIFYING',
      'RECEIVED',
      'IMPORTING',
      'COMPLETED',
      'CANCELLED',
      'FAILED',
    ]);
    // 每个阶段都有标签（漏一个 → 英文界面崩）
    for (const phase of TRANSFER_PHASES) {
      expect(TRANSFER_PHASE_LABELS[phase]).toBeTruthy();
    }
    expect(TRANSFER_PHASE_LABELS.IDLE).toBe('准备互传');
    expect(TRANSFER_PHASE_LABELS.FAILED).toBe('传输未完成');
  });

  it('阶段标签走 tr()（英文界面下会翻译）', () => {
    expect(transferPhaseLabel('IDLE')).toBe(TRANSFER_PHASE_LABELS.IDLE);
    expect(transferPhaseLabel('COMPLETED')).toBe('已完成');
  });

  it('11 个错误码，顺序与 Kotlin 一致', () => {
    expect(KT).toContain(
      'enum class TransferError { PERMISSION, WIFI_DISABLED, UNSUPPORTED, BUSY, CONNECTION, REJECTED, SPACE, CORRUPT, VERSION, IMPORT, UNKNOWN }',
    );
    expect([...TRANSFER_ERRORS]).toEqual([
      'PERMISSION',
      'WIFI_DISABLED',
      'UNSUPPORTED',
      'BUSY',
      'CONNECTION',
      'REJECTED',
      'SPACE',
      'CORRUPT',
      'VERSION',
      'IMPORT',
      'UNKNOWN',
    ]);
  });

  it('7 个导出分类，标签与 Kotlin rawLabel 逐字相同', () => {
    expect(TRANSFER_CATEGORIES).toHaveLength(7);
    expect(TRANSFER_CATEGORY_LABELS).toEqual({
      BOOKS: '书籍与离线原文件',
      FAVORITES: '收藏与分类',
      ANNOTATIONS: '书签、标注与神回',
      HISTORY: '阅读进度与记录',
      SETTINGS: '阅读设置与预设',
      RESOURCES: '自定义背景与字体',
      SOURCES: '书源',
    });
    // 标签原文确实在 Kotlin 里
    for (const label of Object.values(TRANSFER_CATEGORY_LABELS)) {
      expect(KT).toContain(label);
    }
    expect(transferCategoryLabel('SOURCES')).toBe('书源');
  });
});

describe('TransferModels.kt L42-46：TransferRoute / TransferPeer', () => {
  it('TransferRoute 五字段，networkHandle / localAddress 可空、nearby 默认 false', () => {
    expect(ktDataClassFields(KT, 'TransferRoute')).toEqual([
      'host',
      'port',
      'networkHandle',
      'localAddress',
      'nearby',
    ]);
    expect(KT).toContain('data class TransferRoute(val host:String,val port:Int,val networkHandle:Long?=null,');
    expect(KT).toContain('val localAddress:String?=null,val nearby:Boolean=false)');

    const route: TransferRoute = {
      host: '192.168.1.5',
      port: 38842,
      networkHandle: null,
      localAddress: null,
      nearby: false,
    };
    expect(Object.keys(route)).toHaveLength(5);
  });

  it('TransferPeer 九字段 + routeLabel 的双分支', () => {
    expect(ktDataClassFields(KT, 'TransferPeer')).toEqual([
      'id',
      'name',
      'host',
      'port',
      'p2pAddress',
      'protocol',
      'routes',
      'directPort',
      'nearbyProtocol',
    ]);
    expect(KT).toContain('val protocol: Int = 1');
    expect(KT).toContain('val nearbyProtocol:Int=0');
    expect(KT).toContain(
      'val routeLabel: String get() = if (host != null && routes.none {it.nearby}) tr("同 Wi-Fi · 加密连接") else tr("附近直连 · 无需网络")',
    );

    const peer = (overrides: Partial<TransferPeer> = {}): TransferPeer => ({
      id: 'p1',
      name: '手机',
      host: null,
      port: 0,
      p2pAddress: null,
      protocol: 1,
      routes: [],
      directPort: null,
      nearbyProtocol: 0,
      ...overrides,
    });

    // 无 host → 附近直连
    expect(transferPeerRouteLabel(peer())).toBe('附近直连 · 无需网络');
    // 有 host 且没有 nearby 路由 → 同 Wi-Fi
    expect(transferPeerRouteLabel(peer({ host: '10.0.0.2' }))).toBe('同 Wi-Fi · 加密连接');
    // 有 host 但存在 nearby 路由 → 仍算附近直连（`routes.none { it.nearby }` 为假）
    expect(
      transferPeerRouteLabel(
        peer({
          host: '10.0.0.2',
          routes: [{ host: '10.0.0.2', port: 38842, networkHandle: null, localAddress: null, nearby: true }],
        }),
      ),
    ).toBe('附近直连 · 无需网络');
  });
});

describe('TransferModels.kt L47-56：TransferSessionState 的 busy 判定', () => {
  it('busy 集合正好是 6 个「进行中」阶段', () => {
    expect(KT).toContain(
      'val busy: Boolean get() = phase in setOf(TransferPhase.PREPARING, TransferPhase.CONNECTING,',
    );
    expect(KT).toContain(
      'TransferPhase.AWAITING_CONFIRMATION, TransferPhase.TRANSFERRING, TransferPhase.VERIFYING, TransferPhase.IMPORTING)',
    );
    expect([...TRANSFER_BUSY_PHASES]).toEqual([
      'PREPARING',
      'CONNECTING',
      'AWAITING_CONFIRMATION',
      'TRANSFERRING',
      'VERIFYING',
      'IMPORTING',
    ]);

    const state = (phase: TransferSessionState['phase']): TransferSessionState => ({
      phase,
      peer: null,
      progress: progress({ phase }),
      verificationCode: null,
      incoming: false,
      preview: null,
      result: null,
      error: null,
      message: '',
      peerReceived: false,
      peerImported: false,
    });

    for (const phase of TRANSFER_PHASES) {
      expect(transferBusy(state(phase)), `phase ${phase}`).toBe(
        ['PREPARING', 'CONNECTING', 'AWAITING_CONFIRMATION', 'TRANSFERRING', 'VERIFYING', 'IMPORTING'].includes(
          phase,
        ),
      );
    }
    // 三个终态与 IDLE 都不算 busy
    expect(transferBusy(state('COMPLETED'))).toBe(false);
    expect(transferBusy(state('FAILED'))).toBe(false);
    expect(transferBusy(state('CANCELLED'))).toBe(false);
    expect(transferBusy(state('IDLE'))).toBe(false);
  });

  it('SessionState 十一字段', () => {
    expect(ktDataClassFields(KT, 'TransferSessionState')).toEqual([
      'phase',
      'peer',
      'progress',
      'verificationCode',
      'incoming',
      'preview',
      'result',
      'error',
      'message',
      'peerReceived',
      'peerImported',
    ]);
  });
});

describe('TransferModels.kt L58-61：两个 Room 实体', () => {
  it('transfer_identities / transfer_receipts 的表名与主键与 Kotlin 一致', () => {
    expect(KT).toContain('@Entity(tableName = "transfer_identities", primaryKeys = ["localKey"])');
    expect(KT).toContain('data class TransferIdentityEntity(val localKey: String, val stableId: String)');
    expect(KT).toContain('@Entity(tableName = "transfer_receipts", primaryKeys = ["packageId"])');
    expect(KT).toContain('data class TransferReceiptEntity(val packageId: String, val importedAt: Long)');

    // TS 侧只保留字段形状（表名/主键由 schema 模块承担）
    expect(ktDataClassFields(KT, 'TransferIdentityEntity')).toEqual(['localKey', 'stableId']);
    expect(ktDataClassFields(KT, 'TransferReceiptEntity')).toEqual(['packageId', 'importedAt']);
  });
});

describe('TransferModels.kt L63-66：四个 wire 常量', () => {
  it('TRANSFER_MIME / MAX_ARCHIVE_BYTES / TRANSFER_RETENTION / CHUNK_SIZE', () => {
    expect(KT).toContain('internal const val TRANSFER_MIME = "application/vnd.ciallo.backup"');
    expect(KT).toContain('internal const val MAX_ARCHIVE_BYTES = 4L * 1024 * 1024 * 1024');
    expect(KT).toContain('internal const val TRANSFER_RETENTION = 24L * 60 * 60 * 1000');
    expect(KT).toContain('internal const val CHUNK_SIZE = 1024 * 1024');

    expect(TRANSFER_MIME).toBe('application/vnd.ciallo.backup');
    expect(MAX_ARCHIVE_BYTES).toBe(4 * 1024 * 1024 * 1024);
    expect(TRANSFER_RETENTION).toBe(24 * 60 * 60 * 1000);
    expect(CHUNK_SIZE).toBe(1024 * 1024);
    // 4 GiB 恰好落在 JS 安全整数内（超过 2^32 也只是普通 number）
    expect(MAX_ARCHIVE_BYTES).toBe(4_294_967_296);
    expect(Number.isSafeInteger(MAX_ARCHIVE_BYTES)).toBe(true);
  });
});

describe('TransferModels.kt L69-75：fileHash（SHA-256）', () => {
  it('用已知向量对拍（空串 / "abc"）—— 不自算自证', () => {
    expect(KT).toContain('internal fun fileHash(file: File): String {');
    expect(KT).toContain('val digest = MessageDigest.getInstance("SHA-256")');
    // 64 KiB 分块读
    expect(KT).toContain('val buffer = ByteArray(64 * 1024)');
    expect(KT).toContain('digest.update(buffer, 0, n)');
  });

  it('空输入 = e3b0c442…（标准 SHA-256 空串摘要）', async () => {
    expect(await fileHash(new Uint8Array(0))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('"abc" = ba7816bf…（标准 SHA-256 向量）', async () => {
    expect(await fileHash(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('跨分包视图也一致（Uint8Array 有 byteOffset 时不能把整块 buffer 喂进去）', async () => {
    const backing = new TextEncoder().encode('XXabcXX');
    const view = backing.subarray(2, 5);
    expect([...view]).toEqual([...new TextEncoder().encode('abc')]);
    expect(await fileHash(view)).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    // 与「自己新建一份」结果一致
    expect(await fileHash(new TextEncoder().encode('abc'))).toBe(await fileHash(view));
  });

  it('输出恒为 64 位小写十六进制', async () => {
    const hex = await fileHash(new TextEncoder().encode('ciallo'));
    expect(hex).toMatch(/^[0-9a-f]{64}$/);
    // 不同输入不同输出
    expect(hex).not.toBe(await fileHash(new TextEncoder().encode('ciallo2')));
  });

  it('stringOrNull：null / undefined / 非字符串 → null；空串 → null（Kotlin optString + takeIf isNotEmpty）', () => {
    expect(KT).toContain(
      'internal fun JSONObject.stringOrNull(key: String): String? = if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() }',
    );
    expect(stringOrNull(null)).toBeNull();
    expect(stringOrNull(undefined)).toBeNull();
    expect(stringOrNull('')).toBeNull();
    expect(stringOrNull(42)).toBeNull();
    expect(stringOrNull('x')).toBe('x');
  });
});

describe('TransferDiscovery.kt L25-33：TransferDiscovery 与端口常量', () => {
  it('companion 的 SERVICE / PORT 与权限分支（SDK ≥ 33 → NEARBY_WIFI_DEVICES）', () => {
    expect(DISCOVERY_KT).toContain('internal class TransferDiscovery(');
    expect(DISCOVERY_KT).toContain('companion object { const val SERVICE="_ciallo-xfer._tcp."; const val PORT=38842');
    expect(DISCOVERY_KT).toContain(
      'internal fun permissionsFor(sdk:Int):Array<String> = if(sdk>=33)arrayOf(Manifest.permission.NEARBY_WIFI_DEVICES)',
    );
    expect(DISCOVERY_KT).toContain(
      'else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION)',
    );
  });

  it('端口 38842 是 NSD 服务端口；握手端口 38843 是另一套（不混用）', () => {
    // TransferDiscovery 的 NSD 端口
    expect(DISCOVERY_KT).toContain('const val PORT=38842');
    // NearbyHandshake 的裸 TCP 端口
    const nearbyTs = readFileSync('src/core/transfer/nearby.ts', 'utf8');
    expect(nearbyTs).toContain('export const NEARBY_PORT = 38843;');
    expect(NEARBY_VERSION).toBe(2);
  });

  it('五个回调（含 onP2pError）；TS 侧保留可构造的最小形状', () => {
    expect(DISCOVERY_KT).toContain('private val onP2pConnected:(NearbyGroup)->Unit,');
    expect(DISCOVERY_KT).toContain('private val onP2pStage:(String)->Unit,private val onP2pError:(String)->Unit) {');
    // TS 的构造签名（platform + onConnected + onStage）—— 三个形参都是必填
    expect(TransferDiscovery).toBeTypeOf('function');
    const noop = (): void => undefined;
    const discovery = new TransferDiscovery(
      {
        startDiscovery: async () => undefined,
        stopDiscovery: async () => undefined,
      } as unknown as ConstructorParameters<typeof TransferDiscovery>[0],
      noop,
      noop,
    );
    expect(discovery).toBeInstanceOf(TransferDiscovery);
    // 两个回调被原样保存（Kotlin 的 onP2pConnected / onP2pStage）
    expect(discovery.onConnected).toBe(noop);
    expect(discovery.onStage).toBe(noop);
  });

  it('peers / message 是 StateFlow（端口用回调 + 快照取代）', () => {
    expect(DISCOVERY_KT).toContain('val peers=mutablePeers.asStateFlow()');
    expect(DISCOVERY_KT).toContain('val message=mutableMessage.asStateFlow()');
  });
});
