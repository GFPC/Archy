import { queryOne } from '../db.js';
import { getModelKey } from './vault.js';

export interface LlmModelRow {
  id: number;
  provider_name: string;
  model_name: string;
  model_code: string;
  api_base_url: string;
  api_key_masked: string | null;
  fallback_url: string | null;
  temperature: string | number;
  max_context_tokens: number;
  prompt_template_version: string;
  status: 'AVAILABLE' | 'ISSUES';
  is_fallback: number;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmResult {
  text: string;
  provider: string;
  model: string;
  usedFallback: boolean;
  latencyMs: number;
}

export class LlmUnavailableError extends Error {
  constructor(message = 'Языковая модель недоступна. Повторите попытку позже или обратитесь в поддержку') {
    super(message);
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 120_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isAnthropic(model: LlmModelRow) {
  return /anthropic|claude/i.test(`${model.provider_name} ${model.api_base_url} ${model.model_code}`);
}

/** Протокол вызова по адресу: Anthropic или [OI]-совместимый (п. 1.15). */
export async function callProvider(
  base: string,
  apiKey: string,
  model: LlmModelRow,
  messages: LlmMessage[],
  opts: { json?: boolean } = {},
): Promise<string> {
  return isAnthropic(model)
    ? callAnthropic(base, apiKey, model, messages)
    : callOpenAiCompatible(base, apiKey, model, messages, opts);
}

export interface FallbackResult {
  text: string;
  usedFallback: boolean;
  /** индекс сработавшего адреса: 0 — основной, >0 — резервный */
  index: number;
}

/**
 * Перебор адресов провайдера: основной, затем резервный локальный сервер.
 * Отдельная функция, чтобы логика резерва проверялась без БД.
 */
export async function tryTargets(
  targets: string[],
  call: (base: string) => Promise<string>,
): Promise<FallbackResult> {
  let lastError: unknown = null;
  for (let i = 0; i < targets.length; i += 1) {
    try {
      const text = await call(targets[i]!);
      return { text, usedFallback: i > 0, index: i };
    } catch (e) {
      lastError = e;
    }
  }
  throw new LlmUnavailableError(
    lastError instanceof Error && /недоступн/i.test(lastError.message)
      ? lastError.message
      : 'Языковая модель недоступна. Повторите попытку позже или обратитесь в поддержку',
  );
}

/** Запрос к модели: провайдер + резервный локальный сервер при сбое (п. 1.15). */
export async function callLlm(modelId: number, messages: LlmMessage[], opts: { json?: boolean } = {}): Promise<LlmResult> {
  const model = await queryOne<LlmModelRow>('SELECT * FROM llm_models WHERE id = ?', [modelId]);
  if (!model) throw new LlmUnavailableError('Модель не найдена в настройках');

  const apiKey = getModelKey(Number(model.id)) ?? '';
  const started = Date.now();
  const targets = [model.api_base_url, model.fallback_url]
    .filter((u): u is string => Boolean(u))
    .map((u) => u.replace(/\/+$/, ''));

  const { text, usedFallback, index } = await tryTargets(targets, (base) =>
    callProvider(base, apiKey, model, messages, opts),
  );
  if (index > 0) {
    await queryOne('UPDATE llm_models SET status = ? WHERE id = ?', ['AVAILABLE', model.id]);
  }
  return {
    text,
    provider: model.provider_name,
    model: model.model_name,
    usedFallback,
    latencyMs: Date.now() - started,
  };
}

export async function callOpenAiCompatible(
  base: string,
  apiKey: string,
  model: LlmModelRow,
  messages: LlmMessage[],
  opts: { json?: boolean },
): Promise<string> {
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: model.model_code || model.model_name,
      temperature: Number(model.temperature) || 0.1,
      max_tokens: Math.min(8000, Math.max(1024, Math.floor(Number(model.max_context_tokens) / 8))),
      messages,
      ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Провайдер вернул ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('Пустой ответ модели');
  return text;
}

export async function callAnthropic(base: string, apiKey: string, model: LlmModelRow, messages: LlmMessage[]): Promise<string> {
  const url = base.endsWith('/messages') ? base : `${base.replace(/\/v1$/, '')}/v1/messages`;
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const rest = messages.filter((m) => m.role !== 'system');
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: model.model_code || model.model_name,
      max_tokens: 4096,
      temperature: Number(model.temperature) || 0.1,
      system: system || undefined,
      messages: rest.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
    }),
  });
  if (!res.ok) throw new Error(`Провайдер вернул ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { content?: { type: string; text?: string }[] };
  const text = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
  if (!text) throw new Error('Пустой ответ модели');
  return text;
}

/** Проверка связи (кнопка «Проверить связь», п. 1.15). */
export async function healthCheck(model: LlmModelRow, apiKeyOverride?: string): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const started = Date.now();
  const apiKey = apiKeyOverride ?? getModelKey(Number(model.id)) ?? '';
  const base = (model.api_base_url || '').replace(/\/+$/, '');
  if (!base) return { ok: false, message: 'Не указан адрес API', latencyMs: 0 };

  try {
    if (isAnthropic(model)) {
      const url = base.endsWith('/messages') ? base : `${base.replace(/\/v1$/, '')}/v1/messages`;
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({
            model: model.model_code || model.model_name,
            max_tokens: 8,
            messages: [{ role: 'user', content: 'ping' }],
          }),
        },
        20_000,
      );
      return {
        ok: res.ok,
        message: res.ok ? 'Связь установлена' : `Провайдер вернул ${res.status}`,
        latencyMs: Date.now() - started,
      };
    }

    // OpenAI-совместимые: сначала /models, при отсутствии — короткий chat-запрос
    const modelsRes = await fetchWithTimeout(
      `${base}/models`,
      { headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {} },
      20_000,
    );
    if (modelsRes.ok) return { ok: true, message: 'Связь установлена', latencyMs: Date.now() - started };

    const res = await fetchWithTimeout(
      `${base}/chat/completions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model: model.model_code || model.model_name,
          max_tokens: 8,
          messages: [{ role: 'user', content: 'ping' }],
        }),
      },
      20_000,
    );
    return {
      ok: res.ok,
      message: res.ok ? 'Связь установлена' : `Провайдер вернул ${res.status}`,
      latencyMs: Date.now() - started,
    };
  } catch (e) {
    const detail = e instanceof Error ? e.message : 'Ошибка подключения';
    return {
      ok: false,
      message: /fetch failed|ECONNREFUSED|ENOTFOUND/i.test(detail)
        ? 'Ошибка подключения: проверьте адрес и API-ключ'
        : detail,
      latencyMs: Date.now() - started,
    };
  }
}

export function extractJson<T>(text: string): T | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = (fenced?.[1] ?? text).trim();
  const start = raw.search(/[[{]/);
  if (start < 0) return null;
  const candidate = raw.slice(start);
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const end = Math.max(candidate.lastIndexOf('}'), candidate.lastIndexOf(']'));
    if (end > 0) {
      try {
        return JSON.parse(candidate.slice(0, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}
