import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../../api';
import { Badge, ErrorBox, Loading, formatDate, useAsync } from '../../ui';
import { useProject } from './ProjectLayout';

interface HistoryItem {
  id: number;
  gitRepoUrl: string;
  languages: string | null;
  endpoints: number;
  models: number;
  scenarios: number;
  status: string;
  createdAt: string;
}

export default function ReversePage() {
  const { project, reloadProject } = useProject();
  const navigate = useNavigate();
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [languages, setLanguages] = useState('');
  const [restore, setRestore] = useState({ useCases: true, windows: true, transitions: true, dataModel: true, apiSpec: false });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [detected, setDetected] = useState<{ files: number; endpoints: number; models: number; scenarios: number; routes: number; languages: string[] } | null>(null);

  const { data: history, reload } = useAsync(
    () => api.get<{ items: HistoryItem[] }>(`/projects/${project.id}/reverse-engineering/history`),
    [project.id],
  );

  const run = async (force = false) => {
    if (!repoUrl.trim()) {
      setNotice({ tone: 'error', text: 'Укажите адрес репозитория' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.post<{
        added: { useCases: number; windows: number; entities: number; transitions: number };
        detected: { files: number; endpoints: number; models: number; routes: number; languages: string[] };
      }>(`/projects/${project.id}/reverse-engineering/apply`, {
        gitRepoUrl: repoUrl.trim(),
        gitBranch: branch.trim() || 'main',
        languages: languages.trim() || undefined,
        restore,
        force,
      });
      setDetected({
        files: res.detected.files,
        endpoints: res.detected.endpoints,
        models: res.detected.models,
        scenarios: res.detected.endpoints,
        routes: res.detected.routes,
        languages: res.detected.languages,
      });
      setNotice({
        tone: 'success',
        text:
          `Модель восстановлена: прецедентов +${res.added.useCases}, окон +${res.added.windows}, ` +
          `сущностей +${res.added.entities}, переходов +${res.added.transitions}`,
      });
      reload();
      reloadProject();
      navigate(`/projects/${project.id}/use-cases`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'MODEL_NOT_EMPTY') {
        if (window.confirm('Найденные элементы будут добавлены к существующим, одинаковые названия не дублируются. Продолжить?')) {
          await run(true);
        } else {
          setNotice({ tone: 'warn', text: 'Анализ отменён' });
        }
        return;
      }
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось выполнить анализ' });
      reloadProject();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Обратное проектирование</h1>
          <div className="sub">Реконструкция модели ТЗ и диаграммы прецедентов из исходного кода</div>
        </div>
        <div className="actions">
          <button className="primary" onClick={() => run(false)} disabled={busy}>
            {busy && <span className="spinner" />}
            Запустить анализ
          </button>
        </div>
      </div>

      {notice && (
        <div className={`alert ${notice.tone}`} style={{ marginBottom: 14 }}>
          {notice.text}
        </div>
      )}

      <div className="grid cols-2">
        <div className="card">
          <label className="field">
            <span>Адрес Git-репозитория *</span>
            <input value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} placeholder="https://github.com/company/legacy-crm-backend.git" />
          </label>
          <label className="field">
            <span>Ветка</span>
            <input value={branch} onChange={(e) => setBranch(e.target.value)} />
          </label>
          <label className="field">
            <span>Языки и фреймворки проекта</span>
            <input
              value={languages}
              onChange={(e) => setLanguages(e.target.value)}
              placeholder="Python, Django (определяются автоматически, если пусто)"
            />
          </label>

          <div className="section-title" style={{ margin: '14px 0 8px' }}>
            Восстановить части модели ТЗ
          </div>
          <div className="stack tight">
            {[
              ['useCases', 'Прецеденты и диаграмма прецедентов'],
              ['windows', 'Карта окон и переходов'],
              ['transitions', 'Переходы между окнами'],
              ['dataModel', 'Модель данных'],
              ['apiSpec', 'Спецификация API'],
            ].map(([key, label]) => (
              <label key={key} className={`switch-row${restore[key as keyof typeof restore] ? ' on' : ''}`}>
                <input
                  type="checkbox"
                  checked={restore[key as keyof typeof restore]}
                  onChange={(e) => setRestore({ ...restore, [key]: e.target.checked })}
                />
                <span className="t">{label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="card">
          <h3>Найдено в коде</h3>
          {!detected ? (
            <p className="muted small">
              Укажите репозиторий и запустите анализ — система покажет число найденных эндпоинтов, моделей данных и
              бизнес-сценариев.
            </p>
          ) : (
            <div className="grid cols-2">
              <div className="metric">
                <div className="label">Файлов</div>
                <div className="value">{detected.files}</div>
              </div>
              <div className="metric">
                <div className="label">Эндпоинтов</div>
                <div className="value">{detected.endpoints}</div>
              </div>
              <div className="metric">
                <div className="label">Моделей данных</div>
                <div className="value">{detected.models}</div>
              </div>
              <div className="metric">
                <div className="label">Бизнес-сценариев</div>
                <div className="value">{detected.scenarios}</div>
              </div>
              <div className="metric">
                <div className="label">Маршрутов интерфейса</div>
                <div className="value">{detected.routes}</div>
              </div>
              <div className="metric">
                <div className="label">Технологии</div>
                <div className="value" style={{ fontSize: 15 }}>
                  {detected.languages.join(', ') || '—'}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>История анализа</h3>
        {(history?.items ?? []).length === 0 ? (
          <p className="muted small">Анализ ещё не выполнялся.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Репозиторий</th>
                  <th>Технологии</th>
                  <th>Эндпоинты</th>
                  <th>Модели</th>
                  <th>Статус</th>
                  <th>Дата</th>
                </tr>
              </thead>
              <tbody>
                {(history?.items ?? []).map((h) => (
                  <tr key={h.id}>
                    <td className="small">{h.gitRepoUrl}</td>
                    <td className="small">{h.languages ?? '—'}</td>
                    <td>{h.endpoints}</td>
                    <td>{h.models}</td>
                    <td>
                      <Badge tone={h.status === 'READY_FOR_EXPORT' ? 'ok' : 'warn'}>
                        {h.status === 'READY_FOR_EXPORT' ? 'применён к модели' : 'черновик'}
                      </Badge>
                    </td>
                    <td className="small">{formatDate(h.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {busy && <Loading text="Клонирование репозитория и анализ кода…" />}

      {project.reverseEngineeringStatus === 'COMPLETED' && !busy && (
        <p className="muted small" style={{ marginTop: 12 }}>
          Последний анализ завершён. Найденные элементы добавлены в модель ТЗ.
        </p>
      )}
      {project.reverseEngineeringStatus === 'FAILED' && (
        <ErrorBox message="Последний анализ завершился ошибкой. Проверьте адрес репозитория и доступ." />
      )}
    </>
  );
}
