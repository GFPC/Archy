import { useMemo, useRef, useState } from 'react';
import { api, ApiError, upload } from '../../api';
import { Empty, ErrorBox, Loading, useAsync } from '../../ui';
import ZoomImage from '../../components/ZoomImage';
import { useProject } from './projectContext';
import type { UiWindow, UseCase } from '../../types';

export default function WindowsPage() {
  const { project } = useProject();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const { data, loading, error, reload } = useAsync(
    () => api.get<{ items: UiWindow[] }>(`/projects/${project.id}/windows`),
    [project.id],
  );
  const { data: useCases } = useAsync(
    () => api.get<{ items: UseCase[] }>(`/projects/${project.id}/use-cases`),
    [project.id],
  );

  const items = useMemo(() => data?.items ?? [], [data]);

  // Первое окно выбирается сразу: правая панель не пустует, связи с прецедентами
  // видны без лишнего клика. После удаления выбранного окна берётся первое из оставшихся.
  const activeId = selectedId && items.some((w) => w.id === selectedId) ? selectedId : (items[0]?.id ?? null);
  const selected = items.find((w) => w.id === activeId) ?? null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Макеты окон</h1>
        </div>
        <div className="actions">
          <AddWindowButton
            projectId={project.id}
            existingNames={items.map((w) => w.name)}
            onCreated={(created) => {
              reload();
              setSelectedId(created.id);
              setNotice({ tone: 'success', text: `Окно «${created.name}» добавлено` });
            }}
            onError={(message) => setNotice({ tone: 'error', text: message })}
          />
        </div>
      </div>

      {notice && (
        <div className={`alert ${notice.tone}`} style={{ marginBottom: 14 }}>
          {notice.text}
        </div>
      )}
      <ErrorBox message={error} />

      {loading ? (
        <Loading />
      ) : items.length === 0 ? (
        <Empty title="Окна не описаны" />
      ) : (
        <div className="split">
          <div className="card" style={{ padding: 12 }}>
            <div className="thumb-list">
              {items.map((w) => (
                <div
                  key={w.id}
                  className={`thumb${w.id === selectedId ? ' selected' : ''}`}
                  onClick={() => setSelectedId(w.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && setSelectedId(w.id)}
                >
                  {w.imageUrl ? (
                    <img src={w.imageUrl} alt={w.name} />
                  ) : (
                    <div style={{ height: 78, display: 'grid', placeItems: 'center', background: '#f8fafc' }} className="muted small">
                      нет макета
                    </div>
                  )}
                  <span>{w.name}</span>
                </div>
              ))}
            </div>
          </div>

          {selected ? (
            <WindowEditor
              key={selected.id}
              window={selected}
              useCases={useCases?.items ?? []}
              onSaved={(updated) => {
                reload();
                setNotice({ tone: 'success', text: `Окно «${updated.name}» сохранено` });
              }}
              onDeleted={() => {
                setSelectedId(null);
                reload();
                setNotice({ tone: 'success', text: 'Окно удалено' });
              }}
              onError={(message) => setNotice({ tone: 'error', text: message })}
            />
          ) : (
            <div className="card panel-empty">
              <p className="muted">Окно не выбрано</p>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function AddWindowButton({
  projectId,
  existingNames,
  onCreated,
  onError,
}: {
  projectId: number;
  existingNames: string[];
  onCreated: (created: UiWindow) => void;
  onError: (message: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);

  const start = () => {
    setPending(true);
    fileRef.current?.click();
  };

  const onFile = async (file: File) => {
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      onError('Загрузите изображение в формате PNG или JPG');
      setPending(false);
      return;
    }
    const name = window.prompt('Название окна', file.name.replace(/\.(png|jpe?g)$/i, ''));
    if (!name) {
      setPending(false);
      return;
    }
    if (existingNames.some((n) => n.toLowerCase() === name.trim().toLowerCase())) {
      onError('Окно с таким названием уже существует');
      setPending(false);
      return;
    }
    const form = new FormData();
    form.append('image', file);
    form.append('name', name.trim());
    form.append('useCaseIds', JSON.stringify([]));
    try {
      const created = await upload<UiWindow>(`/projects/${projectId}/windows`, form);
      onCreated(created);
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Не удалось загрузить макет');
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <button className="primary" onClick={start} disabled={pending}>
        {pending && <span className="spinner" />}+ Добавить окно
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void onFile(file);
          e.target.value = '';
        }}
      />
    </>
  );
}

function WindowEditor({
  window: win,
  useCases,
  onSaved,
  onDeleted,
  onError,
}: {
  window: UiWindow;
  useCases: UseCase[];
  onSaved: (updated: UiWindow) => void;
  onDeleted: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState(win.name);
  const [linked, setLinked] = useState<number[]>(win.useCaseIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const toggle = (id: number) =>
    setLinked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const save = async () => {
    if (!name.trim()) {
      setError('Укажите название окна');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await api.put<UiWindow>(`/windows/${win.id}`, { name: name.trim(), useCaseIds: linked });
      onSaved(updated);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Не удалось сохранить окно');
    } finally {
      setBusy(false);
    }
  };

  const replaceImage = async (file: File) => {
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      onError('Загрузите изображение в формате PNG или JPG');
      return;
    }
    const form = new FormData();
    form.append('image', file);
    setBusy(true);
    try {
      const updated = await upload<UiWindow>(`/windows/${win.id}/image`, form);
      onSaved(updated);
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Не удалось заменить макет');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Удалить окно «${win.name}»?`)) return;
    setBusy(true);
    try {
      await api.del(`/windows/${win.id}`);
      onDeleted();
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Не удалось удалить окно');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      {error && (
        <div className="alert error" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      <div style={{ marginBottom: 14 }}>
        {win.imageUrl ? (
          <ZoomImage src={win.imageUrl} alt={win.name} />
        ) : (
          <div className="empty" style={{ padding: 28 }}>
            Макет не загружен
          </div>
        )}
      </div>

      <label className="field">
        <span>Название окна</span>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>

      <div style={{ marginBottom: 12 }}>
        <div className="small" style={{ fontWeight: 700, marginBottom: 6 }}>
          Прецеденты, которые выполняются в окне
        </div>
        {useCases.length === 0 ? (
          <p className="muted small">Сначала добавьте прецеденты в разделе «Прецеденты».</p>
        ) : (
          <div className="chip-list">
            {useCases.map((uc) => (
              <label key={uc.id} className="chip" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={linked.includes(uc.id)}
                  onChange={() => toggle(uc.id)}
                  style={{ width: 'auto' }}
                />
                {uc.code} {uc.title}
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="row between">
        <div className="row">
          <button onClick={() => fileRef.current?.click()} disabled={busy}>
            Заменить макет
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void replaceImage(file);
              e.target.value = '';
            }}
          />
          <button className="danger" onClick={remove} disabled={busy}>
            Удалить окно
          </button>
        </div>
        <button className="primary" onClick={save} disabled={busy}>
          {busy && <span className="spinner" />}
          Сохранить окно
        </button>
      </div>
    </div>
  );
}
