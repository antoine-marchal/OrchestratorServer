import { apiClient } from './http';

export interface AiConfig {
  baseUrl: string;
  model: string;
  kerberos: boolean;
  spn: string;
}
export interface AiSettings {
  shared: AiConfig | null;
  personal: AiConfig | null;
}

export const getSettings = () => apiClient.get<AiSettings>('/ai/settings');
export const saveSettings = (scope: keyof AiSettings, config: AiConfig | null) =>
  apiClient.put<{ config: AiConfig | null }>('/ai/settings/' + scope, { config });

export function usesServer(config: AiConfig, shared: AiConfig | null) {
  return config.baseUrl === shared?.baseUrl && config.kerberos === shared.kerberos && config.spn === shared.spn;
}

async function request(config: AiConfig, server: boolean, signal: AbortSignal, body?: object) {
  const path = body ? 'chat/completions' : 'models';
  if (server) return apiClient.requestResponse('/ai/' + path, {
    method: 'POST', body: JSON.stringify({ endpoint: config, body }), signal,
  });
  const url = new URL(config.baseUrl + '/' + path);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Enter an HTTP(S) base URL without credentials, query or fragment.');
  }
  // Never send the WebPanel JWT to a personal provider.
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET', redirect: 'error', referrerPolicy: 'no-referrer',
    credentials: config.kerberos ? 'include' : 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(body ? 180000 : 15000)]),
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  }).catch(() => { throw new Error('Check the model URL, browser access and CORS settings.'); });
  if (!response.ok) throw new Error('Model server returned HTTP ' + response.status);
  return response;
}

export async function listModels(config: AiConfig, server: boolean, signal: AbortSignal): Promise<string[]> {
  const result = await (await request(config, server, signal)).json();
  if (!Array.isArray(result?.data)) throw new Error('Expected an OpenAI model list.');
  return result.data.map((item: any) => item?.id).filter((id: unknown) => typeof id === 'string' && id);
}

export type Turn = { role: 'system' | 'user' | 'assistant'; content: string };
export type Reply = { text: string; thinking: string };

export async function chat(config: AiConfig, server: boolean, signal: AbortSignal, messages: Turn[],
  progress: (reply: Reply) => void): Promise<Reply> {
  const response = await request(config, server, signal, { model: config.model, messages, stream: true });
  let raw = '', thinking = '', finished = false;
  function split(): Reply {
    const match = raw.match(/^\s*<think>([\s\S]*?)(?:<\/think>|$)/i);
    return { text: raw.slice(match?.[0].length ?? 0), thinking: thinking + (match?.[1] ?? '') };
  }
  function consume(data: any) {
    if (data?.error) throw new Error('The model failed to finish the request.');
    const choice = data?.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason === 'length') throw new Error('Incomplete response. Ask for a smaller change.');
    if (choice.finish_reason) finished = true;
    const part = choice.delta ?? choice.message;
    const reasoning = part?.reasoning_content ?? part?.reasoning;
    if (typeof reasoning === 'string') thinking += reasoning;
    if (typeof part?.content === 'string') raw += part.content;
    if (raw.length + thinking.length > 200000) throw new Error('Response too long. Ask for a smaller change.');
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
    if (!finished) throw new Error('Connection interrupted. Retry the request.');
  } else consume(await response.json());
  const reply = split();
  if (!reply.text.trim()) throw new Error('The model returned no answer.');
  return reply;
}
