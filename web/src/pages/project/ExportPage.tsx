import { useState } from 'react';
import { api, ApiError, download } from '../../api';
import { Badge, CheckStatusBadge, ErrorBox, StaleNotice, formatDate, useAsync } from '../../ui';
import { useProject } from './projectContext';
import type { ModelCheckResult } from '../../types';

interface SectionOption {
  key: string;
  title: string;
}

interface ExportDoc {
  id: number;
  title: string;
  pageCount: number;
  sections: { title: string; selected: boolean }[];
  formats: { docx: boolean; pdf: boolean; md: boolean };
  status: string;
  createdAt: string;
}

const FORMATS: { key: 'docx' | 'pdf' | 'md'; label: string }[] = [
  { key: 'docx', label: 'Word' },
  { key: 'pdf', label: 'PDF' },
  { key: 'md', label: 'Markdown' },
];

export default function ExportPage() {
  const { project, reloadProject } = useProject();
  const { data: options } = useAsync(() => api.get<{ sections: SectionOption[] }>(`/projects/${project.id}/export-options`), [
    project.id,
  ]);
  const { data: issues, reload: reloadIssues } = useAsync(
    () => api.get<{ check: ModelCheckResult }>(`/projects/${project.id}/model-issues`),
    [project.id],
  );
  const { data: docs, reload: reloadDocs } = useAsync(
    () => api.get<{ items: ExportDoc[] }>(`/projects/${project.id}/exports`),
    [project.id],
  );

  const [selected, setSelected] = useState<string[]>(['introduction', 'usecase-diagram', 'use-cases', 'window-map', 'data-model']);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warn'; text: string } | null>(null);

  const critical = (issues?.check.criticalCount ?? 0) > 0;

  const rebuildDiagram = async () => {
    try {
      await api.post(`/projects/${project.id}/use-cases/diagram/rebuild`, {});
      reloadProject();
      setNotice({ tone: 'success', text: 'Диаграмма прецедентов обновлена' });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось обновить диаграмму' });
    }
  };

  const runExport = async (format: 'docx' | 'pdf' | 'md') => {
    if (critical) {
      setNotice({ tone: 'error', text: 'Исправьте критичные замечания модели ТЗ' });
      return;
    }
    if (selected.length === 0) {
      setNotice({ tone: 'error', text: 'Отметьте хотя бы один раздел' });
      return;
    }
    setBusy(format);
    setNotice(null);
    try {
      const doc = await api.post<ExportDoc>(`/projects/${project.id}/export`, { sections: selected, formats: [format] });
      await download(`/exports/${doc.id}/download/${format}`, `ТЗ.${format}`);
      reloadDocs();
      setNotice({ tone: 'success', text: `Файл ${format.toUpperCase()} сформирован и скачан` });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PDF_ERROR') {
        setNotice({ tone: 'error', text: 'Ошибка создания PDF. Документ можно скачать в формате Word' });
      } else {
        setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось выполнить экспорт' });
      }
      reloadIssues();
    } finally {
      setBusy(null);
    }
  };

  const downloadAll = async () => {
    setBusy('all');
    try {
      const doc = await api.post<ExportDoc>(`/projects/${project.id}/export`, {
        sections: selected,
        formats: ['docx', 'pdf', 'md'],
      });
      for (const f of FORMATS) await download(`/exports/${doc.id}/download/${f.key}`, `ТЗ.${f.key}`);
      reloadDocs();
      setNotice({ tone: 'success', text: 'ТЗ выгружено во всех форматах' });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось выполнить экспорт' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Экспорт ТЗ</h1>
        </div>
        <div className="actions">
          <button onClick={downloadAll} disabled={busy !== null || critical}>
            Все форматы
          </button>
          {FORMATS.map((f) => (
            <button key={f.key} className={f.key === 'docx' ? 'primary' : ''} onClick={() => runExport(f.key)} disabled={busy !== null || critical}>
              {busy === f.key && <span className="spinner" />}
              Скачать {f.label}
            </button>
          ))}
        </div>
      </div>

      {project.stale.exportDiagram && (
        <StaleNotice
          title="Диаграмма прецедентов в документе устарела"
          reason={project.stale.exportDiagram.reason}
          action={<button onClick={rebuildDiagram}>Обновить диаграмму</button>}
        />
      )}
      {notice && (
        <div className={`alert ${notice.tone}`} style={{ marginBottom: 14 }}>
          {notice.text}
        </div>
      )}

      {critical && (
        <div className="alert error" style={{ marginBottom: 14 }}>
          Исправьте критичные замечания модели ТЗ — экспорт недоступен.
        </div>
      )}

      <div className="split even">
        <div className="card">
          <h3>Разделы документа</h3>
          <div className="stack tight">
            {(options?.sections ?? []).map((s) => (
              <label key={s.key} className={`switch-row${selected.includes(s.key) ? ' on' : ''}`}>
                <input
                  type="checkbox"
                  checked={selected.includes(s.key)}
                  onChange={(e) =>
                    setSelected((prev) => (e.target.checked ? [...prev, s.key] : prev.filter((k) => k !== s.key)))
                  }
                />
                <span className="t">{s.title}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="card">
          <h3>Состояние модели ТЗ</h3>
          {!issues ? (
            <p className="muted small">Проверка выполняется…</p>
          ) : (
            <>
              <div className="row" style={{ marginBottom: 10 }}>
                <Badge tone={issues.check.criticalCount ? 'crit' : 'ok'}>Критично: {issues.check.criticalCount}</Badge>
                <Badge tone={issues.check.warningCount ? 'warn' : 'ok'}>Замечания: {issues.check.warningCount}</Badge>
                <Badge tone="info">Пройдено: {issues.check.passedCount}</Badge>
              </div>
              {issues.check.items
                .filter((i) => i.status !== 'PASS')
                .map((i) => (
                  <div key={i.key} className="check-item" style={{ marginBottom: 8 }}>
                    <div className="row between">
                      <strong>{i.title}</strong>
                      <CheckStatusBadge status={i.status} />
                    </div>
                    <div className="muted small">{i.message}</div>
                    {i.detail && <div className="check-detail">{i.detail}</div>}
                  </div>
                ))}
              {issues.check.items.every((i) => i.status === 'PASS') && (
                <p className="muted small">Замечаний нет, документ можно выгружать.</p>
              )}
            </>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>История экспортов</h3>
        {(docs?.items ?? []).length === 0 ? (
          <p className="muted small">Экспорт ещё не выполнялся.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Документ</th>
                  <th>Разделов</th>
                  <th>Объём</th>
                  <th>Дата</th>
                  <th>Скачать</th>
                </tr>
              </thead>
              <tbody>
                {(docs?.items ?? []).map((d) => (
                  <tr key={d.id}>
                    <td>{d.title}</td>
                    <td>{d.sections.filter((s) => s.selected).length}</td>
                    <td>{d.pageCount} стр.</td>
                    <td className="small">{formatDate(d.createdAt)}</td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        {FORMATS.filter((f) => d.formats[f.key]).map((f) => (
                          <button
                            key={f.key}
                            className="sm"
                            onClick={() => void download(`/exports/${d.id}/download/${f.key}`, `ТЗ.${f.key}`)}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ErrorBox message={null} />
    </>
  );
}
