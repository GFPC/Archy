import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../../api';
import { Badge, CheckStatusBadge, ErrorBox, Loading, formatDate } from '../../ui';
import { useProject } from './ProjectLayout';
import type { ModelCheckResult } from '../../types';

/** Приводит сохранённый результат проверки к ожидаемой форме (в JSON могут быть старые записи). */
function normalize(value: ModelCheckResult | null): ModelCheckResult | null {
  if (!value || !Array.isArray(value.items)) return null;
  return {
    criticalCount: value.criticalCount ?? 0,
    warningCount: value.warningCount ?? 0,
    passedCount: value.passedCount ?? 0,
    items: value.items,
    checkedAt: value.checkedAt ?? new Date().toISOString(),
  };
}

export default function CheckPage() {
  const { project, reloadProject } = useProject();
  const navigate = useNavigate();
  const [check, setCheck] = useState<ModelCheckResult | null>(normalize(project.modelCheck));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'ALL' | 'CRITICAL' | 'WARN' | 'PASS'>('ALL');

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ check: ModelCheckResult }>(`/projects/${project.id}/check`);
      setCheck(normalize(res.check));
      reloadProject();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Не удалось выполнить проверку');
    } finally {
      setBusy(false);
    }
  };

  const hasCritical = (check?.criticalCount ?? 0) > 0;
  const items = (check?.items ?? []).filter((i) => filter === 'ALL' || i.status === filter);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Проверка полноты модели ТЗ</h1>
          <div className="sub">
            Проверяются обязательные поля прецедентов, связь с окнами, достижимость окон, переходы и модель данных
          </div>
        </div>
        <div className="actions">
          <button onClick={() => navigate('../scaffold')} disabled={hasCritical} title={hasCritical ? 'Исправьте критичные замечания' : ''}>
            К генерации каркаса
          </button>
          <button className="primary" onClick={run} disabled={busy}>
            {busy && <span className="spinner" />}
            Перепроверить
          </button>
        </div>
      </div>

      <ErrorBox message={error} />

      {!check ? (
        <div className="card">
          <p className="muted">Проверка ещё не выполнялась. Запустите её, чтобы получить перечень замечаний.</p>
          <button className="primary" onClick={run} disabled={busy} style={{ marginTop: 12 }}>
            {busy && <span className="spinner" />}
            Перепроверить
          </button>
        </div>
      ) : (
        <>
          <div className="metric-row" style={{ marginBottom: 16 }}>
            <div className="metric">
              <div className="label">Критично</div>
              <div className={`value ${check.criticalCount ? 'crit' : 'ok'}`}>{check.criticalCount}</div>
              <div className="foot">блокируют экспорт и генерацию</div>
            </div>
            <div className="metric">
              <div className="label">Замечания</div>
              <div className={`value ${check.warningCount ? 'warn' : 'ok'}`}>{check.warningCount}</div>
              <div className="foot">не блокируют работу</div>
            </div>
            <div className="metric">
              <div className="label">Пройдено</div>
              <div className="value ok">{check.passedCount}</div>
              <div className="foot">проверок без замечаний</div>
            </div>
            <div className="metric">
              <div className="label">Состояние модели</div>
              <div className="value" style={{ fontSize: 18, paddingTop: 6 }}>
                {project.modelStatus === 'READY' ? (
                  <Badge tone="ok">готова к экспорту</Badge>
                ) : project.modelStatus === 'DRAFT' ? (
                  <Badge tone="warn">черновик</Badge>
                ) : (
                  <Badge tone="neutral">не начата</Badge>
                )}
              </div>
              <div className="foot">проверено {formatDate(check.checkedAt)}</div>
            </div>
          </div>

          {hasCritical && (
            <div className="alert warn" style={{ marginBottom: 16 }}>
              Исправьте критичные замечания модели ТЗ — экспорт ТЗ и генерация каркаса недоступны.
            </div>
          )}

          <div className="card flush">
            <div className="card-head">
              <h2>Замечания проверки</h2>
              <div className="right">
                <div className="segmented">
                  {(
                    [
                      ['ALL', `Все (${check.items.length})`],
                      ['CRITICAL', `Критично (${check.criticalCount})`],
                      ['WARN', `Замечания (${check.warningCount})`],
                      ['PASS', `Пройдено (${check.passedCount})`],
                    ] as const
                  ).map(([value, label]) => (
                    <button key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="card-body stack">
              {items.length === 0 && <p className="muted small">В этой категории замечаний нет.</p>}
              {items.map((item) => (
                <div key={item.key} className="check-item">
                  <div className="row between">
                    <strong>{item.title}</strong>
                    <CheckStatusBadge status={item.status} />
                  </div>
                  <div className="muted small" style={{ marginTop: 4 }}>
                    {item.message}
                  </div>
                  {item.detail && <div className="check-detail">{item.detail}</div>}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {busy && !check && <Loading text="Проверка модели…" />}
    </>
  );
}
