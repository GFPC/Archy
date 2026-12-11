/**
 * Нагрузочные тесты HTTP-слоя.
 *
 * Требуют запущенного API (npm run dev:server). Если сервер недоступен,
 * набор помечается пропущенным — обычный `npm test` не должен зависеть от БД.
 *
 * Проверяем: параллелизм, отсутствие утечек, корректность кодов ответа,
 * стабильность под смешанной нагрузкой.
 */
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

const BASE = process.env.API_URL ?? 'http://127.0.0.1:4000/api';
const EMAIL = process.env.LOAD_EMAIL ?? 'admin@company.ru';
const PASSWORD = process.env.LOAD_PASSWORD ?? 'Archy2026';
const PROJECT_ID = Number(process.env.LOAD_PROJECT_ID ?? 1);

let available = false;
let token = '';

const api = async (path: string, init: RequestInit & { token?: string } = {}) => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (init.token ?? token) headers.Authorization = `Bearer ${init.token ?? token}`;
  const t0 = performance.now();
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  const text = await res.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* не JSON */
  }
  return { status: res.status, body, ms: Math.round(performance.now() - t0) };
};

before(async () => {
  try {
    const health = await fetch(`${BASE}/health`);
    const data = (await health.json()) as { db?: boolean };
    if (!data.db) return;
    const login = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    if (!login.ok) return;
    const payload: any = await login.json();
    token = payload.token ?? payload.accessToken ?? '';
    available = Boolean(token);
  } catch {
    available = false;
  }
  if (!available) console.log('      API недоступен — нагрузочные тесты пропущены');
});

describe('нагрузка HTTP: параллельные запросы', () => {
  it('100 параллельных /health отвечают успешно', async (t) => {
    if (!available) return t.skip('API недоступен');
    const results = await Promise.all(Array.from({ length: 100 }, () => api('/health', { token: '' })));
    assert.ok(
      results.every((r) => r.status === 200),
      `ошибки: ${results.filter((r) => r.status !== 200).length}`,
    );
    const max = Math.max(...results.map((r) => r.ms));
    console.log(`      100 /health → max ${max} мс`);
  });

  it('200 параллельных чтений проекта не дают ошибок 5xx', async (t) => {
    if (!available) return t.skip('API недоступен');
    const results = await Promise.all(Array.from({ length: 200 }, () => api(`/projects/${PROJECT_ID}`)));
    const failed = results.filter((r) => r.status >= 500);
    assert.equal(failed.length, 0, `5xx: ${failed.length}`);
    assert.ok(results.every((r) => r.status === 200 || r.status === 403 || r.status === 404));
  });

  it('смешанная нагрузка (чтение + авторизация) стабильна', async (t) => {
    if (!available) return t.skip('API недоступен');
    const tasks = Array.from({ length: 60 }, (_, i) =>
      i % 3 === 0
        ? fetch(`${BASE}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
          })
        : i % 3 === 1
          ? api(`/projects/${PROJECT_ID}`)
          : api(`/projects/${PROJECT_ID}/use-cases`),
    );
    const settled = await Promise.allSettled(tasks);
    const rejected = settled.filter((s) => s.status === 'rejected');
    assert.equal(rejected.length, 0, `отклонено запросов: ${rejected.length}`);
    const responses = settled.map((s) => (s.status === 'fulfilled' ? (s.value as Response | { status: number }).status : 0));
    assert.ok(responses.every((s) => s < 500), 'не должно быть ответов 5xx');
  });

  it('некорректный токен даёт 401 на всех параллельных запросах', async (t) => {
    if (!available) return t.skip('API недоступен');
    const results = await Promise.all(Array.from({ length: 50 }, () => api(`/projects/${PROJECT_ID}`, { token: 'broken.token.value' })));
    assert.ok(results.every((r) => r.status === 401), `коды: ${[...new Set(results.map((r) => r.status))]}`);
  });

  it('битый JSON в теле не роняет сервер', async (t) => {
    if (!available) return t.skip('API недоступен');
    const results = await Promise.all(
      Array.from({ length: 30 }, () =>
        fetch(`${BASE}/projects/${PROJECT_ID}/use-cases`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: '{ это не json',
        }),
      ),
    );
    assert.ok(results.every((r) => r.status >= 400 && r.status < 500), 'должен быть 4xx, а не 5xx');
    // сервер жив после мусорных запросов
    const after = await api('/health', { token: '' });
    assert.equal(after.status, 200);
  });

  it('очень большое тело отклоняется, а не вешает сервер', async (t) => {
    if (!available) return t.skip('API недоступен');
    const big = JSON.stringify({ title: 'x'.repeat(6 * 1024 * 1024) });
    const res = await fetch(`${BASE}/projects/${PROJECT_ID}/use-cases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: big,
    });
    assert.ok(res.status >= 400, `ожидался 4xx, получен ${res.status}`);
    const after = await api('/health', { token: '' });
    assert.equal(after.status, 200);
  });

  it('после нагрузки сервер отвечает за приемлемое время', async (t) => {
    if (!available) return t.skip('API недоступен');
    const probe = await api('/health', { token: '' });
    assert.equal(probe.status, 200);
    assert.ok(probe.ms < 3000, `ответ занял ${probe.ms} мс`);
  });
});
