import { useState } from 'react';
import { api, ApiError, download } from '../../api';
import { Badge, Empty, Loading, formatDate, useAsync } from '../../ui';
import { useProject } from './ProjectLayout';
import { KIND_LABEL, STATUS_LABEL, type CodeLink, type ReportItem, type Suggestion, type VerificationJob } from '../../types';

const CHECKS: { key: keyof VerificationJob['checks']; label: string }[] = [
  { key: 'useCases', label: 'Полнота реализации прецедентов' },
  { key: 'windowsRoutes', label: 'Окна и переходы ↔ компоненты и маршруты интерфейса' },
  { key: 'dtoValidation', label: 'Ограничения и валидация данных' },
  { key: 'hiddenEndpoints', label: 'Незадокументированные эндпоинты и скрытая бизнес-логика' },
  { key: 'edgeExceptions', label: 'Обработка граничных условий и исключений' },
];

type Stage = 'form' | 'mapping' | 'report';

export default function VerificationPage() {
  const { project, reloadProject } = useProject();
  const [stage, setStage] = useState<Stage>('form');
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [checks, setChecks] = useState<Record<string, boolean>>({
    useCases: true,
    windowsRoutes: true,
    dtoValidation: true,
    hiddenEndpoints: true,
    edgeExceptions: true,
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [detected, setDetected] = useState<Record<string, unknown> | null>(null);
  const [jobId, setJobId] = useState<number | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [links, setLinks] = useState<CodeLink[]>([]);
  const [codeOptions, setCodeOptions] = useState<string[]>([]);
  const [report, setReport] = useState<{ job: VerificationJob; items: ReportItem[] } | null>(null);
  const [patch, setPatch] = useState<{ itemId: number; text: string } | null>(null);

  const { data: lastReport } = useAsync(
    () => api.get<{ job: VerificationJob | null; items: ReportItem[] }>(`/projects/${project.id}/verification/report`),
    [project.id],
  );

  const startVerification = async () => {
    if (!repoUrl.trim()) {
      setNotice({ tone: 'error', text: 'Укажите адрес Git-репозитория' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.post<{ jobId: number; detected: Record<string, unknown>; suggestions: Suggestion[] }>(
        `/projects/${project.id}/verification/jobs`,
        {
          gitRepoUrl: repoUrl.trim(),
          gitBranch: branch.trim() || 'main',
          checkUseCases: checks.useCases,
          checkWindowsRoutes: checks.windowsRoutes,
          checkDtoValidation: checks.dtoValidation,
          checkHiddenEndpoints: checks.hiddenEndpoints,
          checkEdgeExceptions: checks.edgeExceptions,
        },
      );
      setDetected(res.detected);
      setJobId(res.jobId);
      setSuggestions(res.suggestions);
      const linksRes = await api.get<{ items: CodeLink[] }>(`/projects/${project.id}/code-links`);
      setLinks(linksRes.items);
      setStage('mapping');
      setNotice({ tone: 'success', text: 'Разбор кода выполнен. Проверьте предложенные пары.' });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось запустить верификацию' });
    } finally {
      setBusy(false);
    }
  };

  const loadCodeOptions = async () => {
    try {
      const res = await api.get<{ items: string[] }>(`/projects/${project.id}/verification/code-options`);
      setCodeOptions(res.items);
    } catch {
      setCodeOptions([]);
    }
  };

  const confirmAll = async () => {
    const toConfirm = links.filter((l) => l.codeRef);
    if (toConfirm.length === 0) {
      setNotice({ tone: 'error', text: 'Подтвердите хотя бы одну пару' });
      return;
    }
    setBusy(true);
    try {
      await api.post(`/projects/${project.id}/code-links`, {
        links: toConfirm.map((l) => ({ elementKind: l.elementKind, elementId: l.elementId, codeRef: l.codeRef })),
      });
      const res = await api.get<{ items: CodeLink[] }>(`/projects/${project.id}/code-links`);
      setLinks(res.items);
      setNotice({ tone: 'success', text: `Подтверждено пар: ${toConfirm.length}` });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось подтвердить пары' });
    } finally {
      setBusy(false);
    }
  };

  const confirmOne = async (link: CodeLink, codeRef: string | null) => {
    setBusy(true);
    try {
      await api.post(`/projects/${project.id}/code-links`, {
        links: [{ elementKind: link.elementKind, elementId: link.elementId, codeRef }],
      });
      const res = await api.get<{ items: CodeLink[] }>(`/projects/${project.id}/code-links`);
      setLinks(res.items);
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось подтвердить пару' });
    } finally {
      setBusy(false);
    }
  };

  const buildReport = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.post<{ job: VerificationJob; items: ReportItem[] }>(
        `/projects/${project.id}/verification/report`,
        { jobId },
      );
      setReport(res);
      setStage('report');
      reloadProject();
      setNotice({ tone: 'success', text: 'Отчёт построен' });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось построить отчёт' });
    } finally {
      setBusy(false);
    }
  };

  const generatePatch = async (item: ReportItem) => {
    setBusy(true);
    try {
      const res = await api.post<{ patch: string }>(`/discrepancies/${item.id}/patch`);
      setPatch({ itemId: item.id, text: res.patch });
      setNotice({ tone: 'success', text: 'Патч сформирован и сохранён файлом diff' });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось сформировать патч' });
    } finally {
      setBusy(false);
    }
  };

  const activeJob = report?.job ?? lastReport?.job ?? null;
  const reportItems = report?.items ?? lastReport?.items ?? [];
  const rate = activeJob?.complianceIndex ?? null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Верификация кода по ТЗ</h1>
          <div className="sub">Эталон — текущая модель ТЗ проекта: прецеденты, окна, переходы и модель данных</div>
        </div>
        <div className="actions">
          <div className="segmented">
            <button className={stage === 'form' ? 'active' : ''} onClick={() => setStage('form')}>
              1. Запуск
            </button>
            <button className={stage === 'mapping' ? 'active' : ''} onClick={() => setStage('mapping')} disabled={links.length === 0}>
              2. Сопоставление
            </button>
            <button
              className={stage === 'report' ? 'active' : ''}
              onClick={() => setStage('report')}
              disabled={!activeJob || activeJob.status !== 'COMPLETED'}
            >
              3. Отчёт
            </button>
          </div>
        </div>
      </div>

      {notice && (
        <div className={`alert ${notice.tone}`} style={{ marginBottom: 14 }}>
          {notice.text}
        </div>
      )}

      {stage === 'form' && (
        <div className="card">
          <div className="grid cols-2">
            <label className="field">
              <span>Адрес Git-репозитория *</span>
              <input value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} placeholder="https://github.com/myteam/delivery-service.git" />
            </label>
            <label className="field">
              <span>Ветка</span>
              <input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" />
            </label>
          </div>

          <div className="section-title" style={{ marginTop: 4 }}>
            Параметры проверки
          </div>
          <div className="grid cols-2" style={{ marginBottom: 16 }}>
            {CHECKS.map((c) => (
              <label key={c.key} className={`switch-row${checks[c.key] ? ' on' : ''}`}>
                <input
                  type="checkbox"
                  checked={checks[c.key]}
                  onChange={(e) => setChecks({ ...checks, [c.key]: e.target.checked })}
                />
                <span className="t">{c.label}</span>
              </label>
            ))}
          </div>

          <div className="row between">
            <span className="muted small">
              {detected ? `Файлов к проверке: ${String(detected.files ?? '—')}` : 'Число файлов будет показано после разбора кода'}
            </span>
            <button className="primary" onClick={startVerification} disabled={busy}>
              {busy && <span className="spinner" />}
              Запустить процесс верификации
            </button>
          </div>
        </div>
      )}

      {stage === 'mapping' && (
        <>
          <div className="card flush" style={{ marginBottom: 14 }}>
            <div className="card-head">
              <h2>Сопоставление «элемент модели — элемент кода»</h2>
              <div className="right">
                <button className="sm" onClick={loadCodeOptions}>
                  Список элементов кода
                </button>
                <button className="sm" onClick={confirmAll} disabled={busy}>
                  Подтвердить предложенные
                </button>
                <button className="primary sm" onClick={buildReport} disabled={busy || !links.some((l) => l.confirmed)}>
                  {busy && <span className="spinner" />}
                  Построить отчёт
                </button>
              </div>
            </div>
            <div className="card-body">
              <p className="muted small" style={{ margin: 0 }}>
                Система предложила пары по совпадению названий, маршрутов и структуры. Проверьте их и при необходимости
                выберите другой элемент кода.
              </p>
            </div>
          </div>

          {links.length === 0 ? (
            <Empty title="Пары не предложены" hint="Запустите верификацию заново с другим репозиторием или веткой." />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Элемент модели ТЗ</th>
                    <th>Тип</th>
                    <th>Элемент кода</th>
                    <th>Статус</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {links.map((l) => (
                    <tr key={`${l.elementKind}-${l.elementId}`}>
                      <td>
                        <strong>{l.elementTitle}</strong>
                        <div className="muted small">{l.requirement.split('\n')[0]}</div>
                      </td>
                      <td>{KIND_LABEL[l.elementKind]}</td>
                      <td>
                        <select
                          value={l.codeRef ?? ''}
                          onChange={(e) => void confirmOne(l, e.target.value || null)}
                          style={{ minWidth: 240 }}
                        >
                          <option value="">— не найдено —</option>
                          {l.codeRef && !codeOptions.includes(l.codeRef) && <option value={l.codeRef}>{l.codeRef}</option>}
                          {codeOptions.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {l.confirmed ? (
                          <Badge tone="ok">Подтверждено</Badge>
                        ) : l.codeRef ? (
                          <Badge tone="info">Предложено</Badge>
                        ) : (
                          <Badge tone="crit">Не найдено</Badge>
                        )}
                      </td>
                      <td>
                        {!l.confirmed && l.codeRef && (
                          <button className="sm" onClick={() => void confirmOne(l, l.codeRef)}>
                            Подтвердить
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {suggestions.some((s) => s.candidates.length > 1) && (
            <div className="card" style={{ marginTop: 16 }}>
              <h3>Альтернативные варианты сопоставления</h3>
              <div className="stack">
                {suggestions
                  .filter((s) => s.candidates.length > 1)
                  .slice(0, 8)
                  .map((s) => (
                    <div key={`${s.elementKind}-${s.elementId}`}>
                      <strong className="small">{s.elementTitle}</strong>
                      <div className="chip-list" style={{ marginTop: 4 }}>
                        {s.candidates.map((c) => (
                          <button
                            key={c.codeRef}
                            className="chip"
                            onClick={() =>
                              void confirmOne(
                                { ...s, codeRef: c.codeRef, status: 'SUGGESTED', confirmed: false } as unknown as CodeLink,
                                c.codeRef,
                              )
                            }
                          >
                            {c.codeRef}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </>
      )}

      {stage === 'report' && (
        <>
          {!activeJob ? (
            <Empty title="Отчёт не построен" hint="Подтвердите пары и нажмите «Построить отчёт»." />
          ) : (
            <>
              <div className="metric-row" style={{ marginBottom: 16 }}>
                <div className="metric">
                  <div className="label">Индекс соответствия</div>
                  <div className={`value ${(rate ?? 0) >= 80 ? 'ok' : 'warn'}`}>{rate ?? 0}%</div>
                  <div className={`progress ${(rate ?? 0) >= 80 ? 'ok' : 'warn'}`} style={{ marginTop: 8 }}>
                    <span style={{ width: `${rate ?? 0}%` }} />
                  </div>
                </div>
                <div className="metric">
                  <div className="label">Соответствует / расхождения</div>
                  <div className="value">
                    {activeJob.totals.matched} / {activeJob.totals.discrepant}
                  </div>
                  <div className="foot">не реализовано: {activeJob.totals.missing}</div>
                </div>
                <div className="metric">
                  <div className="label">Проверено файлов</div>
                  <div className="value">{activeJob.checkedFilesCount}</div>
                  <div className="foot">{formatDate(activeJob.verifiedAt)}</div>
                </div>
              </div>

              <div className="row between" style={{ marginBottom: 12 }}>
                <div className="muted small">
                  {activeJob.gitRepoUrl} ({activeJob.gitBranch})
                </div>
                <div className="row">
                  <button onClick={() => void download(`/projects/${project.id}/verification/report.docx`, 'verification_report.docx')}>
                    Скачать отчёт в Word
                  </button>
                </div>
              </div>

              {rate === 100 && (
                <div className="alert success" style={{ marginBottom: 14 }}>
                  Расхождений не выявлено. Код полностью соответствует ТЗ.
                </div>
              )}

              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Элемент модели</th>
                      <th>Тип</th>
                      <th>Статус</th>
                      <th>Соответствие</th>
                      <th>Элемент кода</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {reportItems.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <strong>{item.elementTitle}</strong>
                          {item.discrepancyDetails && <div className="muted small">{item.discrepancyDetails}</div>}
                          {patch?.itemId === item.id && <pre className="code" style={{ marginTop: 8 }}>{patch.text}</pre>}
                        </td>
                        <td>{KIND_LABEL[item.elementKind]}</td>
                        <td>
                          <Badge tone={item.status === 'MATCHED' ? 'ok' : item.status === 'DISCREPANCY' ? 'warn' : 'crit'}>
                            {STATUS_LABEL[item.status]}
                          </Badge>
                        </td>
                        <td>{item.compliancePercentage}%</td>
                        <td className="small">{item.codeReference ?? '—'}</td>
                        <td>
                          {item.status !== 'MATCHED' && (
                            <button className="sm" onClick={() => void generatePatch(item)} disabled={busy}>
                              Сгенерировать патч кода
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="card" style={{ marginTop: 16 }}>
                <h3>Диаграмма классов кода</h3>
                <p className="muted small">
                  Цвет класса на диаграмме отражает статус соответствия. Ниже — текст диаграммы в формате PlantUML.
                </p>
                <pre className="code">{activeJob.classesPuml ?? '@startuml\n@enduml'}</pre>
              </div>
            </>
          )}
        </>
      )}

      {busy && stage === 'form' && <Loading text="Клонирование репозитория и разбор кода…" />}
    </>
  );
}
