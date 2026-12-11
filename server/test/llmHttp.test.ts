/**
 * Тесты HTTP-слоя LLM.
 *
 * Сеть не используется: глобальный fetch подменяется заглушкой, БД не нужна —
 * проверяются чистые функции callOpenAiCompatible / callAnthropic / callProvider /
 * tryTargets / healthCheck. Логика выбора основной/резервный адрес вынесена в
 * tryTargets, поэтому ветвление «резерв при сбое» проверяется без подмены модулей.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  callAnthropic,
  callOpenAiCompatible,
  callProvider,
  healthCheck,
  tryTargets,
  LlmUnavailableError,
} from '../src/services/llm.js';
import type { LlmModelRow } from '../src/services/llm.js';

const realFetch = globalThis.fetch;
let calls: { url: string; init: RequestInit }[] = [];

type Responder = (url: string) => Response | Promise<Response>;

function mockFetch(responder: Responder) {
  calls = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init: init ?? {} });
    return responder(url);
  }) as typeof fetch;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const model = (over: Partial<LlmModelRow> = {}): LlmModelRow => ({
  id: 1,
  provider_name: 'OpenRouter',
  model_name: 'GPT-4o mini',
  model_code: 'gpt-4o-mini',
  api_base_url: 'https://example.test/v1',
  api_key_masked: null,
  fallback_url: null,
  temperature: '0.1',
  max_context_tokens: 8192,
  prompt_template_version: '1.0',
  status: 'AVAILABLE',
  is_fallback: 0,
  ...over,
});

const anthropicModel = () =>
  model({ id: 2, provider_name: 'Anthropic', model_name: 'Claude', model_code: 'claude-3', api_base_url: 'https://anthropic.test' });

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
  calls = [];
});

describe('callOpenAiCompatible — [OI]-совместимый провайдер', () => {
  it('возвращает текст ответа', async () => {
    mockFetch(() => json({ choices: [{ message: { content: 'привет' } }] }));
    assert.equal(await callOpenAiCompatible('https://example.test/v1', 'key', model(), [{ role: 'user', content: 'тест' }], {}), 'привет');
  });

  it('бьёт в /chat/completions, добавляя путь к базовому адресу', async () => {
    mockFetch(() => json({ choices: [{ message: { content: 'ok' } }] }));
    await callOpenAiCompatible('https://example.test/v1', 'key', model(), [{ role: 'user', content: 'x' }], {});
    assert.equal(calls[0]!.url, 'https://example.test/v1/chat/completions');
    assert.equal(calls[0]!.init.method, 'POST');
  });

  it('не дублирует путь, если он уже указан целиком', async () => {
    mockFetch(() => json({ choices: [{ message: { content: 'ok' } }] }));
    await callOpenAiCompatible('https://example.test/v1/chat/completions', '', model(), [{ role: 'user', content: 'x' }], {});
    assert.equal(calls[0]!.url, 'https://example.test/v1/chat/completions');
  });

  it('передаёт ключ в Authorization, а без ключа не передаёт', async () => {
    mockFetch(() => json({ choices: [{ message: { content: 'ok' } }] }));
    await callOpenAiCompatible('https://example.test/v1', 'secret', model(), [{ role: 'user', content: 'x' }], {});
    assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, 'Bearer secret');

    mockFetch(() => json({ choices: [{ message: { content: 'ok' } }] }));
    await callOpenAiCompatible('https://example.test/v1', '', model(), [{ role: 'user', content: 'x' }], {});
    assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, undefined);
  });

  it('передаёт json-режим через response_format', async () => {
    mockFetch(() => json({ choices: [{ message: { content: '{"a":1}' } }] }));
    await callOpenAiCompatible('https://example.test/v1', '', model(), [{ role: 'user', content: 'x' }], { json: true });
    assert.deepEqual(JSON.parse(String(calls[0]!.init.body)).response_format, { type: 'json_object' });
  });

  it('без json-режима response_format не передаётся', async () => {
    mockFetch(() => json({ choices: [{ message: { content: 'ok' } }] }));
    await callOpenAiCompatible('https://example.test/v1', '', model(), [{ role: 'user', content: 'x' }], {});
    assert.equal(JSON.parse(String(calls[0]!.init.body)).response_format, undefined);
  });

  it('ограничивает max_tokens разумными рамками', async () => {
    for (const tokens of [100, 8192, 1_000_000]) {
      mockFetch(() => json({ choices: [{ message: { content: 'ok' } }] }));
      await callOpenAiCompatible('https://example.test/v1', '', model({ max_context_tokens: tokens }), [{ role: 'user', content: 'x' }], {});
      const body = JSON.parse(String(calls[0]!.init.body));
      assert.ok(body.max_tokens >= 1024 && body.max_tokens <= 8000, `max_tokens ${body.max_tokens} при ${tokens}`);
    }
  });

  it('берёт model_code, а при его отсутствии — model_name', async () => {
    mockFetch(() => json({ choices: [{ message: { content: 'ok' } }] }));
    await callOpenAiCompatible('https://example.test/v1', '', model({ model_code: '' }), [{ role: 'user', content: 'x' }], {});
    assert.equal(JSON.parse(String(calls[0]!.init.body)).model, 'GPT-4o mini');
  });

  it('сообщает об ошибке провайдера, не раскрывая тело целиком', async () => {
    mockFetch(() => new Response('очень длинное тело ошибки '.repeat(50), { status: 500 }));
    await assert.rejects(() => callOpenAiCompatible('https://example.test/v1', '', model(), [{ role: 'user', content: 'x' }], {}), (e: unknown) => {
      assert.match(String((e as Error).message), /500/);
      assert.ok(String((e as Error).message).length < 400, 'тело ошибки должно обрезаться');
      return true;
    });
  });

  it('пустой ответ модели — ошибка, а не пустая строка', async () => {
    mockFetch(() => json({ choices: [{ message: { content: '' } }] }));
    await assert.rejects(() => callOpenAiCompatible('https://example.test/v1', '', model(), [{ role: 'user', content: 'x' }], {}), /Пустой ответ/);
  });

  it('ответ без choices не роняет обработку', async () => {
    mockFetch(() => json({}));
    await assert.rejects(() => callOpenAiCompatible('https://example.test/v1', '', model(), [{ role: 'user', content: 'x' }], {}), /Пустой ответ/);
  });
});

describe('callAnthropic — провайдер Anthropic', () => {
  it('использует /v1/messages и заголовки x-api-key/anthropic-version', async () => {
    mockFetch(() => json({ content: [{ type: 'text', text: 'ответ' }] }));
    assert.equal(await callAnthropic('https://anthropic.test', 'secret', anthropicModel(), [{ role: 'user', content: 'x' }]), 'ответ');
    assert.equal(calls[0]!.url, 'https://anthropic.test/v1/messages');
    const headers = calls[0]!.init.headers as Record<string, string>;
    assert.equal(headers['anthropic-version'], '2023-06-01');
    assert.equal(headers['x-api-key'], 'secret');
  });

  it('не дублирует /v1/messages, если адрес уже полный', async () => {
    mockFetch(() => json({ content: [{ type: 'text', text: 'ok' }] }));
    await callAnthropic('https://anthropic.test/v1/messages', '', anthropicModel(), [{ role: 'user', content: 'x' }]);
    assert.equal(calls[0]!.url, 'https://anthropic.test/v1/messages');
  });

  it('собирает системные сообщения в отдельное поле и склеивает блоки текста', async () => {
    mockFetch(() => json({ content: [{ type: 'text', text: 'часть1' }, { type: 'tool_use' }, { type: 'text', text: 'часть2' }] }));
    const text = await callAnthropic('https://anthropic.test', '', anthropicModel(), [
      { role: 'system', content: 'правила' },
      { role: 'user', content: 'вопрос' },
      { role: 'assistant', content: 'уточнение' },
    ]);
    assert.equal(text, 'часть1часть2');
    const body = JSON.parse(String(calls[0]!.init.body));
    assert.equal(body.system, 'правила');
    assert.deepEqual(body.messages.map((m: { role: string }) => m.role), ['user', 'assistant']);
  });

  it('без системного сообщения поле system не передаётся', async () => {
    mockFetch(() => json({ content: [{ type: 'text', text: 'ok' }] }));
    await callAnthropic('https://anthropic.test', '', anthropicModel(), [{ role: 'user', content: 'x' }]);
    assert.equal(JSON.parse(String(calls[0]!.init.body)).system, undefined);
  });

  it('пустой content — ошибка', async () => {
    mockFetch(() => json({ content: [] }));
    await assert.rejects(() => callAnthropic('https://anthropic.test', '', anthropicModel(), [{ role: 'user', content: 'x' }]), /Пустой ответ/);
  });

  it('ошибка провайдера — исключение с кодом', async () => {
    mockFetch(() => new Response('bad', { status: 401 }));
    await assert.rejects(() => callAnthropic('https://anthropic.test', '', anthropicModel(), [{ role: 'user', content: 'x' }]), /401/);
  });
});

describe('callProvider — выбор протокола по провайдеру', () => {
  it('Anthropic идёт в /v1/messages', async () => {
    mockFetch(() => json({ content: [{ type: 'text', text: 'ok' }] }));
    await callProvider('https://anthropic.test', '', anthropicModel(), [{ role: 'user', content: 'x' }]);
    assert.match(calls[0]!.url, /\/v1\/messages$/);
  });

  it('[OI]-совместимый идёт в /chat/completions', async () => {
    mockFetch(() => json({ choices: [{ message: { content: 'ok' } }] }));
    await callProvider('https://example.test/v1', '', model(), [{ role: 'user', content: 'x' }]);
    assert.match(calls[0]!.url, /\/chat\/completions$/);
  });

  it('claude в имени модели переключает на Anthropic даже без провайдера', async () => {
    mockFetch(() => json({ content: [{ type: 'text', text: 'ok' }] }));
    const m = model({ provider_name: 'Local', model_code: 'claude-3-haiku', api_base_url: 'https://local.test' });
    await callProvider('https://local.test', '', m, [{ role: 'user', content: 'x' }]);
    assert.match(calls[0]!.url, /\/v1\/messages$/);
  });
});

describe('tryTargets — основной адрес и резерв', () => {
  it('первый успешный адрес используется, резерв не трогается', async () => {
    const r = await tryTargets(['a', 'b'], async (base) => `ok:${base}`);
    assert.deepEqual(r, { text: 'ok:a', usedFallback: false, index: 0 });
  });

  it('при сбое первого переключается на резервный и помечает это', async () => {
    const seen: string[] = [];
    const r = await tryTargets(['primary', 'backup'], async (base) => {
      seen.push(base);
      if (base === 'primary') throw new Error('fail');
      return 'резерв';
    });
    assert.equal(r.text, 'резерв');
    assert.equal(r.usedFallback, true);
    assert.equal(r.index, 1);
    assert.deepEqual(seen, ['primary', 'backup']);
  });

  it('когда недоступны все адреса — понятная ошибка без технических деталей', async () => {
    await assert.rejects(
      () =>
        tryTargets(['a', 'b'], async () => {
          throw new Error('ECONNREFUSED 127.0.0.1:11434');
        }),
      (e: unknown) => {
        assert.ok(e instanceof LlmUnavailableError);
        assert.match(e.message, /Языковая модель недоступна/);
        assert.doesNotMatch(e.message, /ECONNREFUSED/);
        return true;
      },
    );
  });

  it('сообщение «Недоступна» от провайдера сохраняется', async () => {
    await assert.rejects(
      () =>
        tryTargets(['a'], async () => {
          throw new LlmUnavailableError('Языковая модель недоступна: квота исчерпана');
        }),
      /квота исчерпана/,
    );
  });

  it('пустой список адресов — ошибка, а не зависание', async () => {
    await assert.rejects(() => tryTargets([], async () => 'ok'), LlmUnavailableError);
  });

  it('не пробует адреса после успеха (нет лишних запросов)', async () => {
    let n = 0;
    await tryTargets(['a', 'b', 'c'], async () => {
      n += 1;
      return 'ok';
    });
    assert.equal(n, 1);
  });

  it('пробует все адреса и запоминает последнюю ошибку', async () => {
    let n = 0;
    await assert.rejects(
      () =>
        tryTargets(['a', 'b', 'c'], async () => {
          n += 1;
          throw new Error('fail');
        }),
      LlmUnavailableError,
    );
    assert.equal(n, 3);
  });
});

describe('healthCheck — «Проверить связь»', () => {
  it('без адреса API возвращает понятное сообщение', async () => {
    const res = await healthCheck(model({ api_base_url: '' }));
    assert.equal(res.ok, false);
    assert.match(res.message, /Не указан адрес API/);
    assert.equal(res.latencyMs, 0);
  });

  it('[OI]: успешный /models считается установленной связью', async () => {
    mockFetch(() => json({ data: [] }));
    const res = await healthCheck(model({ id: 77 }), 'test-key');
    assert.equal(res.ok, true);
    assert.match(res.message, /Связь установлена/);
    assert.equal(calls[0]!.url, 'https://example.test/v1/models');
  });

  it('[OI]: если /models недоступен, пробуется короткий chat-запрос', async () => {
    mockFetch((url) => (url.endsWith('/models') ? new Response('nope', { status: 404 }) : json({ choices: [{ message: { content: 'pong' } }] })));
    const res = await healthCheck(model({ id: 78 }), 'test-key');
    assert.equal(res.ok, true);
    assert.equal(calls.length, 2);
    assert.match(calls[1]!.url, /\/chat\/completions$/);
    assert.equal(JSON.parse(String(calls[1]!.init.body)).max_tokens, 8);
  });

  it('ошибочный код провайдера отражается в сообщении', async () => {
    mockFetch(() => new Response('нет доступа', { status: 401 }));
    const res = await healthCheck(model({ id: 79 }), 'test-key');
    assert.equal(res.ok, false);
    assert.match(res.message, /401/);
  });

  it('Anthropic проверяется коротким сообщением, а не /models', async () => {
    mockFetch(() => json({ content: [{ type: 'text', text: 'ok' }] }));
    const res = await healthCheck({ ...anthropicModel(), id: 80 }, 'test-key');
    assert.equal(res.ok, true);
    assert.match(calls[0]!.url, /\/v1\/messages$/);
  });

  it('сетевой сбой переводится в понятное сообщение об ошибке подключения', async () => {
    globalThis.fetch = (async () => {
      throw new Error('fetch failed');
    }) as typeof fetch;
    const res = await healthCheck(model({ id: 81 }), 'test-key');
    assert.equal(res.ok, false);
    assert.match(res.message, /Ошибка подключения/);
  });

  it('ключ из переопределения попадает в заголовок', async () => {
    mockFetch(() => json({ data: [] }));
    const res = await healthCheck(model({ id: 82 }), 'override-value');
    assert.equal(res.ok, true);
    assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, 'Bearer override-value');
  });

  it('без ключа хранилища заголовок авторизации не отправляется', async () => {
    mockFetch(() => json({ data: [] }));
    await healthCheck(model({ id: 83 }), '');
    assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, undefined);
  });

  it('возвращает замер задержки', async () => {
    mockFetch(() => json({ data: [] }));
    const res = await healthCheck(model({ id: 84 }), 'test-key');
    assert.ok(res.latencyMs >= 0 && res.latencyMs < 5000, `latency ${res.latencyMs}`);
  });
});
