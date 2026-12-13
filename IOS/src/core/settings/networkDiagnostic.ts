import type { HttpClient, HttpResponse } from '@platform/interfaces';

// Same endpoint and deadline as Android NetworkToolboxScreen.probeProxy.
// This measures one app request, not device-wide connectivity or proxy settings.
export const NETWORK_DIAGNOSTIC_URL = 'https://www.gstatic.com/generate_204';
const TIMEOUT_MS = 8_000;

export interface NetworkDiagnosticResult {
  status: 'success' | 'http-error' | 'unexpected-response' | 'timeout' | 'failed' | 'cancelled' | 'unsupported';
  latencyMs: number;
  httpStatus?: number;
}

/** Check only the local adapter. Never probe the endpoint to decide whether to show the button. */
export async function canRunNetworkDiagnostic(http: HttpClient): Promise<boolean> {
  try {
    return (await http.supportsRestrictedSourceHttp?.()) === true;
  } catch {
    return false;
  }
}

function classify({ status, url, body }: HttpResponse): NetworkDiagnosticResult['status'] {
  if (url !== NETWORK_DIAGNOSTIC_URL) return 'unexpected-response';
  if (status === 204 && body.byteLength === 0) return 'success';
  return status >= 400 && status <= 599 ? 'http-error' : 'unexpected-response';
}

/** One foreground action. Each caller owns its signal and can drop a superseded result. */
export async function runNetworkDiagnostic(
  http: HttpClient,
  signal: AbortSignal,
): Promise<NetworkDiagnosticResult> {
  if (signal.aborted) return { status: 'cancelled', latencyMs: 0 };
  const started = performance.now();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  // Cover bridge startup as well as the request, even if the adapter ignores abort.
  const timer = setTimeout(cancel, TIMEOUT_MS);
  const stopped = new Promise<undefined>((resolve) => {
    controller.signal.addEventListener('abort', () => resolve(undefined), { once: true });
  });
  const result = (status: NetworkDiagnosticResult['status'], httpStatus?: number): NetworkDiagnosticResult => ({
    status,
    latencyMs: Math.round(performance.now() - started),
    ...(httpStatus !== undefined && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599
      ? { httpStatus } : {}),
  });
  const interrupted = () => result(signal.aborted ? 'cancelled' : 'timeout');
  try {
    const available = await Promise.race([canRunNetworkDiagnostic(http), stopped]);
    if (controller.signal.aborted) return interrupted();
    if (!available) return result('unsupported');
    const response = await Promise.race([
      http.request({
        url: NETWORK_DIAGNOSTIC_URL,
        method: 'GET',
        restrictedSource: true, // no shared cookie jar, local addresses, or preview fallback
        redirect: 'error',
        maxResponseBytes: 4096,
        timeoutMs: TIMEOUT_MS,
        signal: controller.signal,
      }),
      stopped,
    ]);
    if (controller.signal.aborted || !response) return interrupted();
    return result(classify(response), response.status);
  } catch (error) {
    if (controller.signal.aborted) return interrupted();
    // Do not surface transport messages, headers, or response bodies to the UI.
    return result(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'failed');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}
