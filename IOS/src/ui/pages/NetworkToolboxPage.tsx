import { useCallback, useEffect, useRef, useState } from 'react';
import { AppLanguage } from '@core/i18n';
import {
  canRunNetworkDiagnostic,
  NETWORK_DIAGNOSTIC_URL,
  runNetworkDiagnostic,
  type NetworkDiagnosticResult,
} from '@core/settings/networkDiagnostic';
import { getPlatform, getPlatformKind } from '@platform/index';
import type { NetworkStatus } from '@platform/interfaces';
import { AppButton } from '@ui/components/AppButton';
import { GlassCard } from '@ui/components/GlassCard';
import { TabScreenHeader } from '@ui/components/TabScreenHeader';
import { WenkuIcon } from '@ui/components/wenku/WenkuIcon';
import { useAppStore } from '@ui/state/appStore';
import '../../styles/networkToolbox.css';

const target = new URL(NETWORK_DIAGNOSTIC_URL).hostname;

function connectionLabel(state: NetworkStatus | null, en: boolean): string {
  if (!state) return en ? 'Unknown' : '未知';
  if (!state.connected || state.connectionType === 'none') return en ? 'Offline' : '未连接';
  if (state.connectionType === 'wifi') return en ? 'Wi-Fi or other non-cellular network' : 'Wi-Fi 等非蜂窝网络';
  if (state.connectionType === 'cellular') return en ? 'Cellular' : '蜂窝网络';
  return en ? 'Connected · type unknown' : '已连接 · 类型未知';
}

function resultLabel(result: NetworkDiagnosticResult, en: boolean): string {
  const http = result.httpStatus === undefined ? '' : ' · HTTP ' + result.httpStatus;
  const elapsed = ' · ' + result.latencyMs + ' ms';
  switch (result.status) {
    case 'success': return (en ? 'Test address reached' : '测试地址连接成功') + elapsed;
    case 'http-error': return (en ? 'Request rejected' : '请求未成功') + http + elapsed;
    case 'unexpected-response': return (en ? 'Unexpected response' : '响应与预期不符') + http + elapsed;
    case 'timeout': return (en ? 'Timed out' : '连接超时') + elapsed;
    case 'failed': return en ? 'Could not reach the test address' : '未能连接测试地址';
    case 'cancelled': return en ? 'Test cancelled' : '已取消测试';
    case 'unsupported': return en ? 'Test unavailable on this device' : '当前设备不支持此测试';
  }
}

/** Android NetworkToolboxScreen.kt. Only expose capabilities the active transport actually supports. */
export function NetworkToolboxPage() {
  const en = useAppStore((s) => s.appLanguage === AppLanguage.EN);
  const goBack = useAppStore((s) => s.goBack);
  const [network, setNetwork] = useState<NetworkStatus | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<NetworkDiagnosticResult | null>(null);
  const active = useRef<AbortController | null>(null);
  const statusRead = useRef<symbol | null>(null);
  const help = useRef<HTMLDialogElement>(null);
  const platform = getPlatform();
  const native = getPlatformKind() === 'ios-native';

  const refresh = useCallback(async () => {
    const token = Symbol();
    statusRead.current = token;
    const status = await platform.network.getStatus?.().catch(() => null);
    if (statusRead.current === token) setNetwork(status ?? null);
  }, [platform]);

  const cancel = useCallback(() => {
    if (!active.current) return;
    active.current.abort();
    active.current = null;
    setRunning(false);
    setResult({ status: 'cancelled', latencyMs: 0 });
  }, []);

  useEffect(() => {
    let mounted = true;
    void refresh();
    void canRunNetworkDiagnostic(platform.http).catch(() => false).then((ok) => {
      if (mounted) setAvailable(ok);
    });
    const unsubscribe = platform.appLifecycle.subscribe((foreground) => {
      if (foreground) void refresh();
      else cancel();
    });
    return () => {
      mounted = false;
      statusRead.current = null;
      unsubscribe();
      active.current?.abort();
      active.current = null;
    };
  }, [platform, cancel, refresh]);

  async function testConnection() {
    if (!available || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setRunning(true);
    setResult(null);
    void refresh();
    try {
      const response = await runNetworkDiagnostic(platform.http, controller.signal);
      if (controller.signal.aborted) return;
      if (response.status === 'unsupported') setAvailable(false);
      else setResult(response);
    } catch {
      if (!controller.signal.aborted) setResult({ status: 'failed', latencyMs: 0 });
    } finally {
      if (active.current === controller) {
        active.current = null;
        setRunning(false);
      }
    }
  }

  return (
    <div className="network-toolbox" data-testid="network_toolbox">
      <div className="network-toolbox__content">
        <TabScreenHeader
          title={en ? 'Network toolbox' : '网络工具箱'}
          leading={<button type="button" aria-label={en ? 'Back' : '返回'} onClick={() => { cancel(); goBack(); }}>
            <WenkuIcon symbol="Back" size={24} />
          </button>}
          trailing={<button type="button" aria-label={en ? 'Help' : '使用说明'} onClick={() => help.current?.showModal()}>
            <WenkuIcon symbol="Help" size={24} />
          </button>}
        />
        <GlassCard>
          <h2>{en ? 'Connection' : '网络连接'}</h2>
          {native ? <>
            <div className="network-toolbox__row">
              <span role="status">{connectionLabel(network, en)}</span>
              {platform.network.getStatus && <AppButton variant="outline" size="sm" onClick={() => void refresh()}>
                {en ? 'Refresh' : '刷新'}
              </AppButton>}
            </div>
            <p>{en ? 'The device may be connected without internet access.' : '设备已连接网络，不代表可以访问互联网。'}</p>
          </> : <p>{en ? 'The web preview cannot read the device’s network type.' : '网页预览无法读取设备的网络类型。'}</p>}
        </GlassCard>
        <GlassCard>
          <h2>{en ? 'Connection test' : '连通性测试'}</h2>
          {available === true ? <>
            <p>{en
              ? 'Tap to send one HTTPS request to ' + target + '. This only checks that address, not your book sources or the entire internet.'
              : '点击后向 ' + target + ' 发送一次 HTTPS 请求。结果只代表该地址是否可达，不代表书源或整个网络的状态。'}</p>
            <AppButton fullWidth onClick={running ? cancel : () => void testConnection()}>
              {running ? (en ? 'Cancel test' : '取消测试') : (en ? 'Test connection' : '测试连接')}
            </AppButton>
            <div role="status" className="network-toolbox__result">
              {running ? (en ? 'Testing…' : '正在测试…') : result && resultLabel(result, en)}
            </div>
          </> : <p>{available === null ? (en ? 'Checking device support…' : '正在检查设备支持情况…')
            : (en ? 'This test requires the native app on iOS 17 or later and a supported network connection. No request was sent.'
              : '需要 iOS 17 或更新版本的原生应用支持。当前环境不可用，未发送测试请求。')}</p>}
        </GlassCard>
        <GlassCard>
          <h2>{en ? 'System settings' : '系统网络设置'}</h2>
          <p>{en ? 'Proxy and DNS settings follow the system. This app cannot set a separate proxy, DNS over HTTPS or IPv4 preference.'
            : '代理和 DNS 跟随系统。应用内不能单独设置代理、DNS over HTTPS 或 IPv4 优先。'}</p>
        </GlassCard>
        <dialog ref={help} aria-labelledby="network-toolbox-help-title">
          <h2 id="network-toolbox-help-title">{en ? 'Troubleshooting' : '网络工具箱使用说明'}</h2>
          <p>{en ? 'If a connection times out, check your internet connection and whether the network requires a sign-in.'
            : '如果连接超时，先检查设备能否上网，以及当前网络是否需要登录。'}</p>
          <p>{en ? 'If you see a certificate error, check the device clock. Do not ignore security warnings.'
            : '遇到证书错误，请检查设备日期和时间，不要忽略安全警告。'}</p>
          <p>{en ? 'If only one book source fails, it may be temporarily unavailable. Try again later.'
            : '如果只有一个书源打不开，可能是该站点暂时不可用，可以稍后再试。'}</p>
          <AppButton fullWidth onClick={() => help.current?.close()}>{en ? 'Got it' : '知道了'}</AppButton>
        </dialog>
      </div>
    </div>
  );
}
