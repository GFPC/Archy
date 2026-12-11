import { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { Badge, ErrorBox, Loading, formatDate, useAsync } from '../ui';
import type { LlmModel } from '../types';
import { useAuth } from '../auth';

export default function LlmSettingsPage() {
  const { isRole } = useAuth();
  const { data, loading, error, reload } = useAsync(() => api.get<{ items: LlmModel[] }>('/llm/models'), []);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warn'; text: string } | null>(null);

  const items = data?.items ?? [];
  const selected = items.find((m) => m.id === selectedId) ?? items[0] ?? null;

  useEffect(() => {
    if (!selectedId && items[0]) setSelectedId(items[0].id);
  }, [items, selectedId]);

  if (loading) return <Loading />;
  if (!isRole('ADMIN')) return <div className="alert error">Раздел доступен только администратору системы.</div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Настройки LLM-провайдеров и системы</h1>
          <div className="sub">Параметры сохраняются в защищённом хранилище и доступны при создании проектов</div>
        </div>
      </div>

      {notice && (
        <div className={`alert ${notice.tone}`} style={{ marginBottom: 14 }}>
          {notice.text}
        </div>
      )}
      <ErrorBox message={error} />

      <div className="split">
        <div className="card" style={{ padding: 10 }}>
          <div className="section-title" style={{ padding: '4px 8px 0' }}>
            Провайдеры
          </div>
          <div className="stack tight">
            {items.map((m) => (
              <button
                key={m.id}
                className={`sm${m.id === selected?.id ? ' primary' : ''}`}
                style={{ justifyContent: 'space-between', minHeight: 46, textAlign: 'left' }}
                onClick={() => setSelectedId(m.id)}
              >
                <span>
                  {m.providerName}
                  <br />
                  <span style={{ fontWeight: 500, fontSize: 11, opacity: 0.85 }}>{m.modelName}</span>
                </span>
                <span style={{ fontSize: 11 }}>{m.status === 'ISSUES' ? '⚠' : '●'}</span>
              </button>
            ))}
          </div>
        </div>

        {selected ? (
          <ModelEditor
            key={selected.id}
            model={selected}
            onSaved={(msg) => {
              reload();
              setNotice({ tone: 'success', text: msg });
            }}
            onError={(msg) => setNotice({ tone: 'error', text: msg })}
          />
        ) : (
          <div className="card">
            <p className="muted">Модели не настроены.</p>
          </div>
        )}
      </div>
    </>
  );
}

function ModelEditor({
  model,
  onSaved,
  onError,
}: {
  model: LlmModel;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [form, setForm] = useState({
    providerName: model.providerName,
    modelName: model.modelName,
    modelCode: model.modelCode,
    apiBaseUrl: model.apiBaseUrl,
    fallbackUrl: model.fallbackUrl ?? '',
    temperature: model.temperature,
    maxContextTokens: model.maxContextTokens,
    apiKey: '',
  });
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<{ ok: boolean; message: string; latencyMs: number } | null>(null);

  const patch = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  const checkConnection = async () => {
    setBusy(true);
    setCheck(null);
    try {
      const res = await api.post<{ ok: boolean; message: string; latencyMs: number }>(`/llm/models/${model.id}/check`, {
        apiKey: form.apiKey || undefined,
      });
      setCheck(res);
      if (!res.ok) onError('Ошибка подключения: проверьте адрес и API-ключ');
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Ошибка подключения: проверьте адрес и API-ключ');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await api.put(`/llm/models/${model.id}`, {
        providerName: form.providerName,
        modelName: form.modelName,
        modelCode: form.modelCode,
        apiBaseUrl: form.apiBaseUrl,
        fallbackUrl: form.fallbackUrl || null,
        temperature: Number(form.temperature),
        maxContextTokens: Number(form.maxContextTokens),
        apiKey: form.apiKey || undefined,
      });
      onSaved('Параметры сохранены');
      patch('apiKey', '');
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Не удалось сохранить параметры');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>
          {model.providerName} · {model.modelName}
        </h2>
        <Badge tone={model.status === 'AVAILABLE' ? 'ok' : 'crit'}>
          {model.status === 'AVAILABLE' ? 'Доступна' : 'Сбой'}
        </Badge>
      </div>

      <div className="grid cols-2">
        <label className="field">
          <span>Провайдер</span>
          <input value={form.providerName} onChange={(e) => patch('providerName', e.target.value)} />
        </label>
        <label className="field">
          <span>Название модели</span>
          <input value={form.modelName} onChange={(e) => patch('modelName', e.target.value)} />
        </label>
        <label className="field">
          <span>Идентификатор модели в API</span>
          <input value={form.modelCode} onChange={(e) => patch('modelCode', e.target.value)} />
        </label>
        <label className="field">
          <span>Адрес API</span>
          <input value={form.apiBaseUrl} onChange={(e) => patch('apiBaseUrl', e.target.value)} />
        </label>
        <label className="field">
          <span>API-ключ {model.hasKey ? `(сохранён: ${model.apiKeyMasked})` : '(не задан)'}</span>
          <input
            type="password"
            value={form.apiKey}
            onChange={(e) => patch('apiKey', e.target.value)}
            placeholder="оставьте пустым, чтобы не менять"
          />
        </label>
        <label className="field">
          <span>Адрес локального резервного сервера</span>
          <input
            value={form.fallbackUrl}
            onChange={(e) => patch('fallbackUrl', e.target.value)}
            placeholder="http://localhost:11434/v1"
          />
        </label>
        <label className="field">
          <span>Температура генерации</span>
          <input
            type="number"
            step="0.05"
            min="0"
            max="2"
            value={form.temperature}
            onChange={(e) => patch('temperature', Number(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Размер контекстного окна, токенов</span>
          <input
            type="number"
            min="1024"
            value={form.maxContextTokens}
            onChange={(e) => patch('maxContextTokens', Number(e.target.value))}
          />
        </label>
      </div>

      {check && (
        <div className={`alert ${check.ok ? 'success' : 'error'}`} style={{ marginBottom: 12 }}>
          {check.message} ({check.latencyMs} мс)
        </div>
      )}

      <div className="row between">
        <span className="muted small">
          Шаблон запросов: {model.promptTemplateVersion} · проверка связи: {formatDate(model.lastHealthCheckAt)}
        </span>
        <div className="row">
          <button onClick={checkConnection} disabled={busy}>
            Проверить связь
          </button>
          <button className="primary" onClick={save} disabled={busy}>
            {busy && <span className="spinner" />}
            Сохранить параметры
          </button>
        </div>
      </div>
    </div>
  );
}
