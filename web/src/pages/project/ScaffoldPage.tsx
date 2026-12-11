import { useEffect, useMemo, useState } from 'react';
import { api, ApiError, download } from '../../api';
import { Empty, ErrorBox, Loading, useAsync } from '../../ui';
import { useProject } from './ProjectLayout';
import type { ProjectFile, UseCase } from '../../types';

export default function ScaffoldPage() {
  const { project, reloadProject } = useProject();
  const [selectedUseCases, setSelectedUseCases] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [activeFile, setActiveFile] = useState<ProjectFile | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const { data, loading, error, reload } = useAsync(
    () =>
      api.get<{ items: ProjectFile[]; modifiedCount: number; scaffoldingStatus: string }>(
        `/projects/${project.id}/files`,
      ),
    [project.id],
  );
  const { data: useCases } = useAsync(
    () => api.get<{ items: UseCase[] }>(`/projects/${project.id}/use-cases`),
    [project.id],
  );

  useEffect(() => {
    if (useCases?.items.length && selectedUseCases.length === 0) {
      setSelectedUseCases(useCases.items.filter((u) => u.selectedForScaffolding).map((u) => u.id));
    }
  }, [useCases, selectedUseCases.length]);

  const files = data?.items ?? [];
  const tree = useMemo(() => {
    const map = new Map<string, ProjectFile[]>();
    for (const f of files) {
      const parts = f.path.split('/');
      const dir = parts.length > 1 ? parts.slice(0, -1).join('/') : '.';
      const arr = map.get(dir) ?? [];
      arr.push(f);
      map.set(dir, arr);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [files]);

  const openFile = async (file: ProjectFile) => {
    setBusy(true);
    setEditing(false);
    try {
      const full = await api.get<ProjectFile>(`/files/${file.id}`);
      setActiveFile(full);
      setDraft(full.content ?? '');
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось открыть файл' });
    } finally {
      setBusy(false);
    }
  };

  const saveFile = async () => {
    if (!activeFile) return;
    setBusy(true);
    try {
      const updated = await api.put<ProjectFile>(`/files/${activeFile.id}`, { content: draft });
      setActiveFile(updated);
      setEditing(false);
      reload();
      setNotice({ tone: 'success', text: 'Файл сохранён. Пометка «изменён вручную» установлена.' });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось сохранить файл' });
    } finally {
      setBusy(false);
    }
  };

  const generate = async (force = false) => {
    if (selectedUseCases.length === 0) {
      setNotice({ tone: 'error', text: 'Отметьте прецеденты, для которых нужен каркас' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.post<{ generated: number; items: ProjectFile[]; llmUsed: boolean }>(
        `/projects/${project.id}/scaffold/generate`,
        { useCaseIds: selectedUseCases, force, useLlm: true },
      );
      setNotice({
        tone: 'success',
        text: `Каркас сгенерирован: файлов ${res.generated}${res.llmUsed ? ' (с участием LLM)' : ' (базовый генератор)'}`,
      });
      reload();
      reloadProject();
      const first = res.items[0];
      if (first) void openFile(first);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'HAS_MODIFIED_FILES') {
        if (window.confirm('Изменённые вручную файлы будут перезаписаны. Продолжить?')) {
          await generate(true);
        } else {
          setNotice({ tone: 'warn', text: 'Генерация отменена' });
        }
        return;
      }
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось сгенерировать каркас' });
      reloadProject();
    } finally {
      setBusy(false);
    }
  };

  const downloadZip = async () => {
    setBusy(true);
    try {
      await download(`/projects/${project.id}/scaffold/download`, 'skeleton.zip');
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Ошибка архивации файлов. Повторите попытку' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Генерация каркаса проекта</h1>
          <div className="sub">
            Каркас строится по модели ТЗ: сущности — доменные модели, прецеденты — use cases и DTO, окна — страницы интерфейса
          </div>
        </div>
        <div className="actions">
          <button onClick={downloadZip} disabled={busy || files.length === 0}>
            Скачать ZIP проекта
          </button>
          <button className="primary" onClick={() => generate(false)} disabled={busy}>
            {busy && <span className="spinner" />}
            Создать каркас
          </button>
        </div>
      </div>

      {notice && (
        <div className={`alert ${notice.tone}`} style={{ marginBottom: 14 }}>
          {notice.text}
        </div>
      )}
      <ErrorBox message={error} />

      {project.modelStatus !== 'READY' && (
        <div className="alert warn" style={{ marginBottom: 14 }}>
          Модель ТЗ неполна: завершите редактирование и выполните проверку полноты — иначе генерация каркаса недоступна.
        </div>
      )}

      <div className="split">
        <div className="card flush">
          <div className="card-head">
            <h2>Прецеденты для каркаса</h2>
            <div className="right">
              <button
                className="sm"
                onClick={() => {
                  const all = (useCases?.items ?? []).map((u) => u.id);
                  setSelectedUseCases(selectedUseCases.length === all.length ? [] : all);
                }}
                disabled={(useCases?.items ?? []).length === 0}
              >
                {selectedUseCases.length === (useCases?.items ?? []).length ? 'Снять все' : 'Отметить все'}
              </button>
            </div>
          </div>
          <div className="card-body">
            {(useCases?.items ?? []).length === 0 ? (
              <p className="muted small">Прецеденты не описаны.</p>
            ) : (
              <div className="stack tight">
                {(useCases?.items ?? []).map((uc) => (
                  <label key={uc.id} className={`switch-row${selectedUseCases.includes(uc.id) ? ' on' : ''}`}>
                    <input
                      type="checkbox"
                      checked={selectedUseCases.includes(uc.id)}
                      onChange={(e) => {
                        setSelectedUseCases((prev) =>
                          e.target.checked ? [...prev, uc.id] : prev.filter((id) => id !== uc.id),
                        );
                      }}
                    />
                    <span>
                      <span className="t">
                        {uc.code} · {uc.title}
                      </span>
                      <span className="d">{uc.actor}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
            <p className="muted small" style={{ marginTop: 12, marginBottom: 0 }}>
              Отмечено прецедентов: <strong>{selectedUseCases.length}</strong>
            </p>
          </div>
        </div>

        {loading ? (
          <Loading />
        ) : files.length === 0 ? (
          <Empty title="Каркас не сгенерирован" hint="Отметьте прецеденты и нажмите «Создать каркас»." />
        ) : (
          <div className="card flush" style={{ minWidth: 0 }}>
            <div className="card-head">
              <h2>Файлы каркаса</h2>
              <div className="right muted small">
                {files.length} файлов{data && data.modifiedCount > 0 ? ` · изменено вручную: ${data.modifiedCount}` : ''}
              </div>
            </div>
            <div className="split even" style={{ gap: 0 }}>
              <div className="file-tree" style={{ border: 'none', borderRadius: 0, maxHeight: 560 }}>
                {tree.map(([dir, group]) => (
                  <div key={dir}>
                    <div className="dir">{dir}</div>
                    {group.map((f) => (
                      <button
                        key={f.id}
                        className={activeFile?.id === f.id ? 'active' : ''}
                        onClick={() => void openFile(f)}
                      >
                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {f.name}
                        </span>
                        {f.isModified && <span title="Изменён вручную">✎</span>}
                      </button>
                    ))}
                  </div>
                ))}
              </div>

              <div className="card-body" style={{ minWidth: 0, borderLeft: '1px solid var(--line)' }}>
                {activeFile ? (
                  <>
                    <div className="row between" style={{ marginBottom: 10 }}>
                      <div>
                        <strong>{activeFile.path}</strong>
                        <div className="muted small">
                          {activeFile.language} · {activeFile.size} байт
                          {activeFile.isModified ? ' · изменён вручную' : ''}
                        </div>
                      </div>
                      <div className="row">
                        {editing ? (
                          <>
                            <button className="sm" onClick={() => setEditing(false)}>
                              Отмена
                            </button>
                            <button className="primary sm" onClick={saveFile} disabled={busy}>
                              Сохранить
                            </button>
                          </>
                        ) : (
                          <button className="sm" onClick={() => setEditing(true)}>
                            Редактировать код
                          </button>
                        )}
                      </div>
                    </div>
                    {editing ? (
                      <textarea
                        className="code-editor"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        spellCheck={false}
                      />
                    ) : (
                      <pre className="code">{activeFile.content ?? draft}</pre>
                    )}
                  </>
                ) : (
                  <Empty title="Файл не выбран" hint="Выберите файл в дереве слева." />
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
