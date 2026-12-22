import { useEffect, useMemo, useState } from 'react';
import { api, ApiError, download } from '../../api';
import { Empty, ErrorBox, Loading, StaleNotice, useAsync } from '../../ui';
import { useProject } from './projectContext';
import type { ProjectFile, UseCase } from '../../types';

export default function ScaffoldPage() {
  const { project, reloadProject } = useProject();
  const [selectedUseCases, setSelectedUseCases] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [activeFile, setActiveFile] = useState<ProjectFile | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [fileFilter, setFileFilter] = useState('');
  const [collapsed, setCollapsed] = useState<string[]>([]);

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
  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, fileFilter]);

  const tree = useMemo(() => {
    const map = new Map<string, ProjectFile[]>();
    for (const f of filteredFiles) {
      const parts = f.path.split('/');
      const dir = parts.length > 1 ? parts.slice(0, -1).join('/') : '.';
      const arr = map.get(dir) ?? [];
      arr.push(f);
      map.set(dir, arr);
    }
    for (const arr of map.values()) arr.sort((a, b) => a.name.localeCompare(b.name));
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [filteredFiles]);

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
        text: `Каркас сгенерирован: файлов ${res.generated}${res.llmUsed ? ' (с участием языковой модели)' : ''}`,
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

      {project.stale.scaffold && (
        <StaleNotice
          title="Каркас устарел"
          reason={project.stale.scaffold.reason}
          action={
            <button onClick={() => generate(false)} disabled={busy}>
              Создать каркас заново
            </button>
          }
        />
      )}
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
          <Empty title="Каркас не сгенерирован" />
        ) : (
          <div className="card flush files-card" style={{ minWidth: 0 }}>
            <div className="card-head">
              <h2>Файлы каркаса</h2>
              <div className="right muted small">
                {files.length} файлов{data && data.modifiedCount > 0 ? ` · изменено вручную: ${data.modifiedCount}` : ''}
              </div>
            </div>
            <div className="files-body">
              <div className="files-tree">
                <div className="files-search">
                  <input
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                    placeholder="Поиск по пути файла"
                    aria-label="Поиск файла"
                  />
                </div>
                <div className="files-tree-scroll">
                  {tree.length === 0 ? (
                    <p className="muted small" style={{ padding: '8px 10px', margin: 0 }}>
                      Ничего не найдено
                    </p>
                  ) : (
                    tree.map(([dir, group]) => {
                      const isCollapsed = collapsed.includes(dir) && !fileFilter.trim();
                      return (
                        <div key={dir} className={`tree-dir${isCollapsed ? ' collapsed' : ''}`}>
                          <button
                            className="tree-dir-head"
                            onClick={() =>
                              setCollapsed((prev) =>
                                prev.includes(dir) ? prev.filter((d) => d !== dir) : [...prev, dir],
                              )
                            }
                            title={dir}
                          >
                            <span className="chev">▼</span>
                            <span className="nowrap" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {dir}
                            </span>
                            <span className="count">{group.length}</span>
                          </button>
                          {!isCollapsed &&
                            group.map((f) => (
                              <button
                                key={f.id}
                                className={`tree-file${activeFile?.id === f.id ? ' active' : ''}`}
                                onClick={() => void openFile(f)}
                                title={f.path}
                              >
                                <FileBadge name={f.name} />
                                <span className="fname">{f.name}</span>
                                {f.isModified && (
                                  <span className="mod" title="Изменён вручную">
                                    ✎
                                  </span>
                                )}
                              </button>
                            ))}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="files-preview">
                {activeFile ? (
                  <>
                    <div className="files-preview-head">
                      <span className="path" title={activeFile.path}>
                        {activeFile.path}
                      </span>
                      <span className="muted small nowrap">
                        {activeFile.language} · {formatSize(activeFile.size)}
                        {activeFile.isModified ? ' · изменён вручную' : ''}
                      </span>
                      <div className="row actions">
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
                      <div className="card-body">
                        <textarea
                          className="code-editor"
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          spellCheck={false}
                        />
                      </div>
                    ) : (
                      <div className="files-preview-body">
                        <CodeLines text={activeFile.content ?? draft} />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="card-body">
                    <Empty title="Файл не выбран" />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

/** Расширение файла → короткая метка с цветом. */
function badgeKind(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'ts') return 'ts';
  if (ext === 'tsx') return 'tsx';
  if (ext === 'json') return 'json';
  if (ext === 'md') return 'md';
  if (ext === 'sql') return 'sql';
  if (ext === 'css') return 'css';
  return 'other';
}

function FileBadge({ name }: { name: string }) {
  const kind = badgeKind(name);
  const label = kind === 'other' ? (name.split('.').pop() ?? '?').slice(0, 2) : kind === 'tsx' ? 'x' : kind;
  return <span className={`fbadge ${kind}`}>{label}</span>;
}

function formatSize(size: number) {
  if (size < 1024) return `${size} Б`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} КБ`;
  return `${(size / 1024 / 1024).toFixed(1)} МБ`;
}

/** Код с нумерацией строк — читается заметно легче сплошного полотна. */
function CodeLines({ text }: { text: string }) {
  const lines = text.replace(/\n$/, '').split('\n');
  return (
    <div className="code-lines">
      {lines.map((line, i) => (
        <div key={i} className="code-line">
          <span className="ln">{i + 1}</span>
          <span className="tx">{line === '' ? ' ' : line}</span>
        </div>
      ))}
    </div>
  );
}
