import { tr } from '../i18n';
import { apiClient } from './http';

export interface AiConfig {
  baseUrl: string;
  model: string;
  /** Assistant harness: auto, compact (small models) or full. */
  profile?: 'auto' | 'compact' | 'full';
  kerberos: boolean;
  /** With kerberos: the browser calls the model with the user's own ticket. */
  browser?: boolean;
  spn: string;
  /** Read-only: an API token is saved on the server (never sent back). */
  hasToken?: boolean;
  /** Write-only: omitted keeps the saved token, '' removes it. */
  apiToken?: string;
}
export interface AiSettings {
  shared: AiConfig | null;
  personal: AiConfig | null;
}

export const getSettings = () => apiClient.get<AiSettings>('/ai/settings');
export const saveSettings = (scope: keyof AiSettings, config: AiConfig | null) =>
  apiClient.put<{ config: AiConfig | null }>('/ai/settings/' + scope, { config });

type Endpoint = Omit<AiConfig, 'model' | 'hasToken'>;
export const fromBrowser = (e: Endpoint) => e.kerberos && !!e.browser;

const reported = new Set<string>();
function report(e: Endpoint, path: string, event: { ok: boolean; status?: number; ms?: number; error?: string }) {
  const key = e.baseUrl + '/' + path;
  if (event.ok && reported.has(key)) return;
  if (event.ok) reported.add(key);
  apiClient.requestResponse('/ai/events', {
    method: 'POST', body: JSON.stringify({ baseUrl: e.baseUrl, path, ...event }),
  }).catch(() => {});
}

/**
 * Kerberos with the user's identity: the browser negotiates with the model server
 * itself (Edge/Chrome send the Windows ticket to intranet hosts). The model server
 * must allow credentialed CORS from this origin and answer the OPTIONS preflight
 * without authentication. The WebPanel JWT is never sent there.
 */
async function direct(e: Endpoint, path: string, signal: AbortSignal, timeout: number, body?: object) {
  const url = new URL(e.baseUrl + '/' + path);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error(tr('Enter an HTTP(S) base URL without credentials, query or fragment.'));
  }
  const started = performance.now();
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? 'POST' : 'GET', mode: 'cors', credentials: 'include', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body && JSON.stringify(body),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    const message = tr('The browser could not reach ') + e.baseUrl + tr('. Check that the model server allows credentialed CORS from ') +
      location.origin + tr(' (Access-Control-Allow-Origin and Allow-Credentials, OPTIONS without authentication), ') +
      tr('that its certificate is trusted by this computer, and that the browser sends Kerberos to this host (intranet zone).');
    report(e, path, { ok: false, error: (error as Error).message || tr('network or CORS error') });
    throw new Error(message);
  }
  const ms = Math.round(performance.now() - started);
  if (!response.ok) {
    const hint = response.status === 401
      ? tr(' The browser did not send a Kerberos ticket accepted by the server: check the intranet zone or AuthServerAllowlist policy, and klist.')
      : response.status === 403 ? tr(' Your account is not allowed on this model server.') : '';
    report(e, path, { ok: false, status: response.status, ms });
    throw new Error(tr('Model server returned HTTP ') + response.status + '.' + hint);
  }
  report(e, path, { ok: true, status: response.status, ms });
  return response;
}

// Otherwise every model request goes through the Orchestrator server: no CORS,
// no certificate checks, and Kerberos uses the server account.
export async function listModels(signal: AbortSignal, endpoint: Endpoint): Promise<string[]> {
  const response = fromBrowser(endpoint)
    ? await direct(endpoint, 'models', signal, 15000)
    : await apiClient.requestResponse('/ai/models', { method: 'POST', body: JSON.stringify({ endpoint }), signal });
  const result = await response.json();
  if (!Array.isArray(result?.data)) throw new Error(tr('Expected an OpenAI model list.'));
  return result.data.map((item: any) => item?.id).filter((id: unknown) => typeof id === 'string' && id);
}

export type Turn = { role: 'system' | 'user' | 'assistant'; content: string };
export type Reply = { text: string; thinking: string };

export async function chat(config: AiConfig, signal: AbortSignal, messages: Turn[],
  progress: (reply: Reply) => void): Promise<Reply> {
  const response = fromBrowser(config)
    ? await direct(config, 'chat/completions', signal, 180000, { model: config.model, messages, stream: true })
    : await apiClient.requestResponse('/ai/chat/completions', {
      method: 'POST', body: JSON.stringify({ body: { messages, stream: true } }), signal,
    });
  let raw = '', thinking = '', finished = false;
  function split(): Reply {
    const match = raw.match(/^\s*<think>([\s\S]*?)(?:<\/think>|$)/i);
    return { text: raw.slice(match?.[0].length ?? 0), thinking: thinking + (match?.[1] ?? '') };
  }
  function consume(data: any) {
    if (data?.error) throw new Error(tr('The model failed to finish the request.'));
    const choice = data?.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason === 'length') throw new Error(tr('Incomplete response. Ask for a smaller change.'));
    if (choice.finish_reason) finished = true;
    const part = choice.delta ?? choice.message;
    const reasoning = part?.reasoning_content ?? part?.reasoning;
    if (typeof reasoning === 'string') thinking += reasoning;
    if (typeof part?.content === 'string') raw += part.content;
    if (raw.length + thinking.length > 200000) throw new Error(tr('Response too long. Ask for a smaller change.'));
    progress(split());
  }
  if (response.body && response.headers.get('content-type')?.includes('text/event-stream')) {
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    try {
      stream: while (true) {
        const { done, value } = await reader.read();
        pending += value ?? '\n';
        const lines = pending.split('\n');
        pending = lines.pop()!;
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') { finished = true; break stream; }
          if (data) consume(JSON.parse(data));
        }
        if (done) break;
      }
    } finally { await reader.cancel().catch(() => {}); }
    if (!finished) throw new Error(tr('Connection interrupted. Retry the request.'));
  } else consume(await response.json());
  const reply = split();
  if (!reply.text.trim()) throw new Error(tr('The model returned no answer.'));
  return reply;
}
