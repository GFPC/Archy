import { useState } from 'react';
import { api, ApiError } from '../../api';
import { Empty, ErrorBox, Loading, useAsync } from '../../ui';
import { useProject } from './ProjectLayout';
import type { DataEntity, EntityField, UseCase } from '../../types';

const TYPES = ['uuid', 'string', 'text', 'int', 'decimal', 'boolean', 'date', 'datetime', 'enum'];

export default function DataPage() {
  const { project } = useProject();
  const [selectedId, setSelectedId] = useState<number | null>(null);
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
        <div className="split">
          <div className="card" style={{ padding: 10 }}>
            <div className="section-title" style={{ padding: '4px 8px 0' }}>
              Сущности
            </div>
            <div className="stack tight">
              {items.map((e) => (
                <button
                  key={e.id}
                  className={`sm${e.id === selectedId ? ' primary' : ''}`}
                  style={{ justifyContent: 'space-between', minHeight: 38 }}
                  onClick={() => setSelectedId(e.id)}
                >
                  <span>{e.name}</span>
                  <span className="muted small">{e.fields.length} поля</span>
                </button>
              ))}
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

          <UseCaseDataPanel
            useCases={useCases?.items ?? []}
            fieldOptions={items.flatMap((e) => e.fields.map((f) => `${e.name}.${f.name}`))}
            onSaved={() => setNotice({ tone: 'success', text: 'Данные прецедента сохранены' })}
            onError={(message) => setNotice({ tone: 'error', text: message })}
          />
        </div>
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
          Поля
        </span>
        <button
          className="sm"
          onClick={() => setFields((prev) => [...prev, { name: '', type: 'string', required: true, constraints: '' }])}
        >
          + Добавить поле
        </button>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Имя</th>
              <th>Тип</th>
              <th>Обязательное</th>
              <th>Ограничение</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {fields.map((f, i) => (
              <tr key={i}>
                <td>
                  <input value={f.name} onChange={(e) => update(i, { name: e.target.value })} placeholder="pickup_address" />
                </td>
                <td>
                  <select value={TYPES.includes(f.type) ? f.type : 'string'} onChange={(e) => update(i, { type: e.target.value })}>
                    {TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <label className="check" style={{ whiteSpace: 'nowrap' }}>
                    <input
                      type="checkbox"
                      checked={f.required}
                      onChange={(e) => update(i, { required: e.target.checked })}
                      style={{ width: 'auto' }}
                    />
                    обязательное
                  </label>
                </td>
                <td>
                  <input
                    value={f.constraints}
                    onChange={(e) => update(i, { constraints: e.target.value })}
                    placeholder="до 255 символов"
                  />
                </td>
                <td>
                  <button className="ghost sm" onClick={() => setFields((prev) => prev.filter((_, idx) => idx !== i))}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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

      <div className="small" style={{ fontWeight: 700, margin: '10px 0 6px' }}>
        Входные данные
      </div>
      <div className="chip-list">
        {fieldOptions.map((f) => (
          <label key={f} className="chip" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={input.includes(f)} onChange={() => toggle(input, setInput, f)} style={{ width: 'auto' }} />
            {f}
          </label>
        ))}
        {fieldOptions.length === 0 && <span className="muted small">Сначала добавьте поля сущностей.</span>}
      </div>

      <div className="small" style={{ fontWeight: 700, margin: '12px 0 6px' }}>
        Выходные данные
      </div>
      <div className="chip-list">
        {fieldOptions.map((f) => (
          <label key={f} className="chip" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={output.includes(f)} onChange={() => toggle(output, setOutput, f)} style={{ width: 'auto' }} />
            {f}
          </label>
        ))}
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
