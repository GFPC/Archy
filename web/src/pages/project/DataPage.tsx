import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { Empty, ErrorBox, Loading, useAsync } from '../../ui';
import { useProject } from './ProjectLayout';
import type { DataEntity, EntityField, UseCase } from '../../types';

const TYPES = ['uuid', 'string', 'text', 'int', 'decimal', 'boolean', 'date', 'datetime', 'enum'];

/** Русское склонение по числу: 1 поле, 2 поля, 5 полей. */
function plural(n: number, one: string, few: string, many: string) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} ${one}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}

export default function DataPage() {
  const { project } = useProject();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [filter, setFilter] = useState('');
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const { data, loading, error, reload } = useAsync(
    () => api.get<{ items: DataEntity[] }>(`/projects/${project.id}/entities`),
    [project.id],
  );
  const { data: useCases } = useAsync(
    () => api.get<{ items: UseCase[] }>(`/projects/${project.id}/use-cases`),
    [project.id],
  );

  const items = data?.items ?? [];
  const selected = items.find((e) => e.id === selectedId) ?? null;
  const visibleEntities = filter.trim()
    ? items.filter((e) => e.name.toLowerCase().includes(filter.trim().toLowerCase()))
    : items;

  // первая сущность выбирается автоматически: не нужно лишний раз искать её в списке
  useEffect(() => {
    if (items.length === 0) return;
    if (selectedId === null || !items.some((e) => e.id === selectedId)) {
      setSelectedId(items[0].id);
    }
  }, [items, selectedId]);

  const create = async () => {
    const name = window.prompt('Название сущности (например, Order)');
    if (!name?.trim()) return;
    try {
      const created = await api.post<DataEntity>(`/projects/${project.id}/entities`, {
        name: name.trim(),
        fields: [{ name: 'id', type: 'uuid', required: true, constraints: 'уникальное' }],
      });
      reload();
      setSelectedId(created.id);
      setNotice({ tone: 'success', text: `Сущность ${created.name} добавлена` });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось добавить сущность' });
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Модель данных</h1>
          <div className="sub">Сущности и поля используются при генерации каркаса и верификации кода</div>
        </div>
        <div className="actions">
          <button className="primary" onClick={create}>
            + Сущность
          </button>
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
        <Empty title="Модель данных не описана" hint="Добавьте сущности с полями: имя, тип, обязательность и ограничения." />
      ) : (
        <>
          <div className="split wide-left data-split">
          <div className="card data-side" style={{ padding: 10 }}>
            <div className="section-title" style={{ padding: '4px 8px 0' }}>
              Сущности ({items.length})
            </div>
            <div className="side-search">
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Найти сущность…"
                aria-label="Поиск сущности"
              />
            </div>
            <div className="side-list">
              {visibleEntities.map((e) => (
                <button
                  key={e.id}
                  className={`side-item${e.id === selectedId ? ' active' : ''}`}
                  onClick={() => setSelectedId(e.id)}
                >
                  <span className="side-item-title">{e.name}</span>
                  <span className="side-item-meta">{plural(e.fields.length, 'поле', 'поля', 'полей')}</span>
                </button>
              ))}
              {visibleEntities.length === 0 && <p className="muted small">Ничего не найдено.</p>}
            </div>
          </div>

          {selected ? (
            <EntityEditor
              key={selected.id}
              entity={selected}
              onSaved={(updated) => {
                reload();
                setNotice({ tone: 'success', text: `Сущность ${updated.name} сохранена` });
              }}
              onDeleted={() => {
                setSelectedId(null);
                reload();
                setNotice({ tone: 'success', text: 'Сущность удалена' });
              }}
              onError={(message) => setNotice({ tone: 'error', text: message })}
            />
          ) : (
            <div className="card">
              <p className="muted">Выберите сущность, чтобы отредактировать поля.</p>
            </div>
          )}
        </div>

        <UseCaseDataPanel
          useCases={useCases?.items ?? []}
          fieldOptions={items.flatMap((e) => e.fields.map((f) => `${e.name}.${f.name}`))}
          onSaved={() => setNotice({ tone: 'success', text: 'Данные прецедента сохранены' })}
          onError={(message) => setNotice({ tone: 'error', text: message })}
        />
        </>
      )}
    </>
  );
}

function EntityEditor({
  entity,
  onSaved,
  onDeleted,
  onError,
}: {
  entity: DataEntity;
  onSaved: (updated: DataEntity) => void;
  onDeleted: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState(entity.name);
  const [description, setDescription] = useState(entity.description);
  const [fields, setFields] = useState<EntityField[]>(entity.fields);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (index: number, patch: Partial<EntityField>) =>
    setFields((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)));

  const save = async () => {
    if (!name.trim()) {
      setError('Укажите название сущности');
      return;
    }
    const bad = fields.find((f) => !f.name.trim() || !f.type.trim());
    if (bad) {
      setError('У каждого поля должны быть имя и тип');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await api.put<DataEntity>(`/entities/${entity.id}`, {
        name: name.trim(),
        description: description.trim() || null,
        fields,
      });
      onSaved(updated);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Не удалось сохранить модель');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Удалить сущность ${entity.name}?`)) return;
    setBusy(true);
    try {
      await api.del(`/entities/${entity.id}`);
      onDeleted();
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Не удалось удалить сущность');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>Сущность</h2>
        <button className="danger sm" onClick={remove} disabled={busy}>
          Удалить сущность
        </button>
      </div>

      {error && (
        <div className="alert error" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      <div className="grid cols-2">
        <label className="field">
          <span>Название сущности</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Описание</span>
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
      </div>

      <div className="row between" style={{ marginBottom: 8 }}>
        <span className="small" style={{ fontWeight: 700 }}>
          Поля ({fields.length})
        </span>
        <button
          className="sm"
          onClick={() => setFields((prev) => [...prev, { name: '', type: 'string', required: true, constraints: '' }])}
        >
          + Добавить поле
        </button>
      </div>

      <div className="field-editor">
        <div className="field-editor-head">
          <span>Имя</span>
          <span>Тип</span>
          <span>Обяз.</span>
          <span>Ограничение</span>
          <span />
        </div>
        <div className="field-editor-body">
          {fields.map((f, i) => (
            <div className="field-row" key={i}>
              <input value={f.name} onChange={(e) => update(i, { name: e.target.value })} placeholder="pickup_address" />
              <select value={TYPES.includes(f.type) ? f.type : 'string'} onChange={(e) => update(i, { type: e.target.value })}>
                {TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <label className="field-req" title="Обязательное поле">
                <input
                  type="checkbox"
                  checked={f.required}
                  onChange={(e) => update(i, { required: e.target.checked })}
                />
              </label>
              <input
                value={f.constraints}
                onChange={(e) => update(i, { constraints: e.target.value })}
                placeholder="до 255 символов"
              />
              <button className="ghost sm icon-btn" title="Удалить поле" onClick={() => setFields((prev) => prev.filter((_, idx) => idx !== i))}>
                ✕
              </button>
            </div>
          ))}
          {fields.length === 0 && <p className="muted small">Полей пока нет — добавьте первое.</p>}
        </div>
      </div>

      <div className="row end" style={{ marginTop: 12 }}>
        <button className="primary" onClick={save} disabled={busy}>
          {busy && <span className="spinner" />}
          Сохранить модель
        </button>
      </div>
    </div>
  );
}

function UseCaseDataPanel({
  useCases,
  fieldOptions,
  onSaved,
  onError,
}: {
  useCases: UseCase[];
  fieldOptions: string[];
  onSaved: () => void;
  onError: (message: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(useCases[0]?.id ?? null);
  const uc = useCases.find((u) => u.id === selectedId) ?? null;
  const [input, setInput] = useState<string[]>(uc?.inputFields ?? []);
  const [output, setOutput] = useState<string[]>(uc?.outputFields ?? []);
  const [busy, setBusy] = useState(false);

  if (useCases.length === 0) {
    return (
      <div className="card">
        <h3>Данные прецедента</h3>
        <p className="muted small">Прецеденты ещё не описаны.</p>
      </div>
    );
  }

  const toggle = (list: string[], setList: (v: string[]) => void, value: string) =>
    setList(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  const save = async () => {
    if (!uc) return;
    setBusy(true);
    try {
      await api.put(`/use-cases/${uc.id}`, { inputFields: input, outputFields: output });
      onSaved();
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Не удалось сохранить данные прецедента');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h3>Данные прецедента</h3>
      <label className="field">
        <span>Прецедент</span>
        <select
          value={selectedId ?? ''}
          onChange={(e) => {
            const id = e.target.value === '' ? null : Number(e.target.value);
            setSelectedId(id);
            const next = useCases.find((u) => u.id === id);
            setInput(next?.inputFields ?? []);
            setOutput(next?.outputFields ?? []);
          }}
        >
          {useCases.map((u) => (
            <option key={u.id} value={u.id}>
              {u.code} {u.title}
            </option>
          ))}
        </select>
      </label>

      <div className="split even" style={{ gap: 14, marginTop: 4 }}>
        <div>
          <div className="row between" style={{ marginBottom: 6 }}>
            <span className="small strong">Входные данные</span>
            <span className="badge">{input.length}</span>
          </div>
          <div className="chip-list chip-list-scroll">
            {fieldOptions.map((f) => (
              <label key={f} className={`chip selectable${input.includes(f) ? ' on' : ''}`}>
                <input
                  type="checkbox"
                  checked={input.includes(f)}
                  onChange={() => toggle(input, setInput, f)}
                  style={{ width: 'auto' }}
                />
                {f}
              </label>
            ))}
            {fieldOptions.length === 0 && <span className="muted small">Сначала добавьте поля сущностей.</span>}
          </div>
        </div>

        <div>
          <div className="row between" style={{ marginBottom: 6 }}>
            <span className="small strong">Выходные данные</span>
            <span className="badge">{output.length}</span>
          </div>
          <div className="chip-list chip-list-scroll">
            {fieldOptions.map((f) => (
              <label key={f} className={`chip selectable${output.includes(f) ? ' on' : ''}`}>
                <input
                  type="checkbox"
                  checked={output.includes(f)}
                  onChange={() => toggle(output, setOutput, f)}
                  style={{ width: 'auto' }}
                />
                {f}
              </label>
            ))}
            {fieldOptions.length === 0 && <span className="muted small">Нет полей сущностей.</span>}
          </div>
        </div>
      </div>

      <div className="row end" style={{ marginTop: 12 }}>
        <button className="primary sm" onClick={save} disabled={busy || !uc}>
          {busy && <span className="spinner" />}
          Сохранить данные
        </button>
      </div>
    </div>
  );
}
