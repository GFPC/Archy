import { useState } from 'react';
import { api, ApiError } from '../api';
import { Badge, ErrorBox, Loading, formatDate, useAsync } from '../ui';
import type { ModelFix, MonitoringModel } from '../types';

export default function MonitoringPage() {
  const { data, loading, error, reload } = useAsync(
    () => api.get<{ models: MonitoringModel[]; fixes: ModelFix[] }>('/llm/monitoring'),
    [],
  );
  const [selected, setSelected] = useState<MonitoringModel | null>(null);
  const [fixType, setFixType] = useState<'UPDATE_PROMPT_TEMPLATE' | 'SWITCH_FALLBACK' | 'RESTART_SERVICE'>(
    'UPDATE_PROMPT_TEMPLATE',
  );
  const [version, setVersion] = useState('2.1.4');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const models = data?.models ?? [];

  const applyFix = async () => {
    if (!selected) {
      setNotice({ tone: 'error', text: 'Выберите модель со статусом «Сбой»' });
      return;
    }
    setBusy(true);
    try {
      await api.post('/llm/monitoring/fix', {
        modelId: selected.id,
        fixType,
        promptTemplateVersion: fixType === 'UPDATE_PROMPT_TEMPLATE' ? version : undefined,
      });
      setNotice({ tone: 'success', text: 'Исправление применено, статус модели обновлён' });
      setSelected(null);
      reload();
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось применить исправление' });
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loading />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Мониторинг моделей и исправления</h1>
          <div className="sub">Статус «Сбой» получает модель, не прошедшая проверку связи</div>
        </div>
      </div>

      {notice && (
        <div className={`alert ${notice.tone}`} style={{ marginBottom: 14 }}>
          {notice.text}
        </div>
      )}
      <ErrorBox message={error} />

      <div className="split wide-left">
        <div className="card flush">
          <div className="card-head">
            <h2>Подключённые модели</h2>
            <div className="right muted small">выберите строку для применения исправления</div>
          </div>
          <div className="table-wrap flush">
            <table className="table">
              <thead>
                <tr>
                  <th>Модель</th>
                  <th>Статус</th>
                  <th>Шаблон</th>
                  <th>Проверка</th>
                  <th>Исправлений</th>
                </tr>
              </thead>
              <tbody>
                {models.map((m) => (
                  <tr
                    key={m.id}
                    className={`clickable${selected?.id === m.id ? ' selected' : ''}`}
                    onClick={() => setSelected(m)}
                  >
                    <td>
                      <strong>{m.providerName}</strong>
                      <div className="muted small">{m.modelName}</div>
                    </td>
                    <td>
                      <Badge tone={m.status === 'AVAILABLE' ? 'ok' : 'crit'}>
                        {m.status === 'AVAILABLE' ? 'Доступна' : 'Сбой'}
                      </Badge>
                    </td>
                    <td className="small">{m.promptTemplateVersion}</td>
                    <td className="small">{formatDate(m.lastHealthCheckAt)}</td>
                    <td>{m.fixesCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3>Применение исправления</h3>
          {!selected ? (
            <p className="muted small">Выберите модель в списке слева.</p>
          ) : (
            <>
              <p className="small">
                Модель: <strong>{selected.providerName}</strong> ({selected.modelName}), статус{' '}
                <Badge tone={selected.status === 'AVAILABLE' ? 'ok' : 'crit'}>
                  {selected.status === 'AVAILABLE' ? 'Доступна' : 'Сбой'}
                </Badge>
              </p>
              <div className="stack tight" style={{ marginBottom: 12 }}>
                <label className={`switch-row${fixType === 'UPDATE_PROMPT_TEMPLATE' ? ' on' : ''}`}>
                  <input
                    type="radio"
                    checked={fixType === 'UPDATE_PROMPT_TEMPLATE'}
                    onChange={() => setFixType('UPDATE_PROMPT_TEMPLATE')}
                  />
                  <span>
                    <span className="t">Обновить шаблон запросов</span>
                    <span className="d">Новая версия шаблона для всех запросов к модели</span>
                  </span>
                </label>
                {fixType === 'UPDATE_PROMPT_TEMPLATE' && (
                  <label className="field" style={{ margin: '4px 0 0 12px' }}>
                    <span>Версия шаблона</span>
                    <input value={version} onChange={(e) => setVersion(e.target.value)} />
                  </label>
                )}
                <label className={`switch-row${fixType === 'SWITCH_FALLBACK' ? ' on' : ''}`}>
                  <input
                    type="radio"
                    checked={fixType === 'SWITCH_FALLBACK'}
                    onChange={() => setFixType('SWITCH_FALLBACK')}
                  />
                  <span>
                    <span className="t">Переключиться на резервную модель</span>
                    <span className="d">{selected.fallbackUrl || 'резервный адрес не задан'}</span>
                  </span>
                </label>
                <label className={`switch-row${fixType === 'RESTART_SERVICE' ? ' on' : ''}`}>
                  <input
                    type="radio"
                    checked={fixType === 'RESTART_SERVICE'}
                    onChange={() => setFixType('RESTART_SERVICE')}
                  />
                  <span>
                    <span className="t">Перезапустить сервис</span>
                    <span className="d">Повторить проверку связи после перезапуска</span>
                  </span>
                </label>
              </div>
              <button className="primary" onClick={applyFix} disabled={busy}>
                {busy && <span className="spinner" />}
                Применить исправление
              </button>
            </>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Журнал исправлений</h3>
        {(data?.fixes ?? []).length === 0 ? (
          <p className="muted small">Исправления ещё не применялись.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Модель</th>
                  <th>Тип</th>
                  <th>Описание</th>
                  <th>Сотрудник</th>
                  <th>Результат</th>
                  <th>Дата</th>
                </tr>
              </thead>
              <tbody>
                {(data?.fixes ?? []).map((f) => (
                  <tr key={f.id}>
                    <td>#{f.modelId}</td>
                    <td className="small">{f.fixType}</td>
                    <td className="small">{f.details}</td>
                    <td className="small">{f.appliedBy}</td>
                    <td>
                      <Badge tone={f.status === 'APPLIED' ? 'ok' : 'crit'}>
                        {f.status === 'APPLIED' ? 'Применено' : f.status === 'FAILED' ? 'Ошибка' : 'Отменено'}
                      </Badge>
                    </td>
                    <td className="small">{formatDate(f.appliedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
