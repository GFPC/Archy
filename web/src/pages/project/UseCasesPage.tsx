import { useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../../api';
import { Badge, Empty, ErrorBox, Loading, Modal, useAsync } from '../../ui';
import { useProject } from './projectContext';
import type { AltScenario, FieldOption, UseCase } from '../../types';
import UseCaseDiagram from '../../components/UseCaseDiagram';

export default function UseCasesPage() {
  const { project, reloadProject } = useProject();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warn'; text: string } | null>(null);

  const { data, loading, error, reload } = useAsync(
    () => api.get<{ items: UseCase[] }>(`/projects/${project.id}/use-cases`),
    [project.id],
  );
  const { data: diagram, reload: reloadDiagram } = useAsync(
    () => api.get<{ puml: string }>(`/projects/${project.id}/use-cases/diagram`),
    [project.id, data?.items.length],
  );
  const { data: fieldOptions } = useAsync(
    () => api.get<{ items: FieldOption[] }>(`/projects/${project.id}/entities/field-options`),
    [project.id],
  );

  const items = data?.items ?? [];
  const selected = items.find((u) => u.id === selectedId) ?? null;

  const create = async () => {
    try {
      const created = await api.post<UseCase>(`/projects/${project.id}/use-cases`, {
        title: 'Новый прецедент',
        actor: 'Пользователь',
      });
      reload();
      reloadDiagram();
      reloadProject();
      setSelectedId(created.id);
      setNotice({ tone: 'success', text: `Создан прецедент ${created.code}` });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось создать прецедент' });
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Прецеденты</h1>
        </div>
        <div className="actions">
          <button onClick={() => setImportOpen(true)}>Загрузить диаграмму PlantUML</button>
          <button className="primary" onClick={create}>
            + Добавить прецедент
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
        <Empty
          title="Прецеденты не описаны"
          hint="Добавьте первый прецедент или загрузите диаграмму PlantUML — прецеденты и акторы будут добавлены в таблицу."
          action={
            <button className="primary" onClick={create}>
              + Добавить прецедент
            </button>
          }
        />
      ) : (
        <div className={selected ? 'split' : ''}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Код</th>
                  <th>Название</th>
                  <th>Актор</th>
                  <th>Статус</th>
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr
                    key={u.id}
                    className={u.id === selectedId ? 'selected' : ''}
                    tabIndex={0}
                    role="button"
                    aria-pressed={u.id === selectedId}
                    aria-label={`Открыть прецедент ${u.code} ${u.title}`}
                    onClick={() => setSelectedId(u.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(u.id);
                      }
                    }}
                  >
                    <td style={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{u.code}</td>
                    <td>{u.title}</td>
                    <td>{u.actor}</td>
                    <td>
                      <Badge tone={u.status === 'FILLED' ? 'ok' : 'warn'}>
                        {u.status === 'FILLED' ? 'Заполнен' : 'Черновик'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selected && (
            <UseCaseEditor
              key={selected.id}
              useCase={selected}
              fieldOptions={fieldOptions?.items ?? []}
              onSaved={(updated) => {
                reload();
                reloadDiagram();
                reloadProject();
                setNotice({ tone: 'success', text: `Прецедент ${updated.code} сохранён` });
              }}
              onDeleted={() => {
                setSelectedId(null);
                reload();
                reloadDiagram();
                reloadProject();
                setNotice({ tone: 'success', text: 'Прецедент удалён' });
              }}
              onClose={() => setSelectedId(null)}
              onError={(message) => setNotice({ tone: 'error', text: message })}
            />
          )}
        </div>
      )}

      {items.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="row between" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Диаграмма прецедентов</h2>
          </div>
          <UseCaseDiagram useCases={items} projectName={project.name} />
          {diagram?.puml && (
            <details style={{ marginTop: 12 }}>
              <summary className="muted small" style={{ cursor: 'pointer' }}>
                Текст диаграммы в формате PlantUML
              </summary>
              <pre className="code" style={{ marginTop: 8 }}>
                {diagram.puml}
              </pre>
            </details>
          )}
        </div>
      )}

      {importOpen && (
        <ImportDiagramModal
          projectId={project.id}
          onClose={() => setImportOpen(false)}
          onImported={(added, skipped) => {
            reload();
            reloadDiagram();
            reloadProject();
            setImportOpen(false);
            setNotice({
              tone: added > 0 ? 'success' : 'warn',
              text:
                added > 0
                  ? `Добавлено прецедентов: ${added}${skipped ? `, пропущено дубликатов: ${skipped}` : ''}`
                  : 'Все прецеденты из диаграммы уже есть в таблице',
            });
          }}
          onError={(message) => setNotice({ tone: 'error', text: message })}
        />
      )}
    </>
  );
}

function UseCaseEditor({
  useCase,
  fieldOptions,
  onSaved,
  onDeleted,
  onClose,
  onError,
}: {
  useCase: UseCase;
  fieldOptions: FieldOption[];
  onSaved: (updated: UseCase) => void;
  onDeleted: () => void;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const [form, setForm] = useState({
    code: useCase.code,
    title: useCase.title,
    actor: useCase.actor,
    preconditions: useCase.preconditions,
    mainScenario: useCase.mainScenario,
    postcondition: useCase.postcondition,
    altScenarios: useCase.altScenarios.length ? useCase.altScenarios : [],
    inputFields: useCase.inputFields,
    outputFields: useCase.outputFields,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patch = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const save = async () => {
    if (!form.title.trim()) {
      setError('Укажите название прецедента');
      return;
    }
    if (!form.actor.trim()) {
      setError('Укажите актора');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await api.put<UseCase>(`/use-cases/${useCase.id}`, form);
      onSaved(updated);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Не удалось сохранить прецедент');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Удалить прецедент ${useCase.code}?`)) return;
    setBusy(true);
    try {
      await api.del(`/use-cases/${useCase.id}`);
      onDeleted();
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Не удалось удалить прецедент');
    } finally {
      setBusy(false);
    }
  };

  const addAlt = () => patch('altScenarios', [...form.altScenarios, { condition: '', text: '' }]);
  const updateAlt = (index: number, key: keyof AltScenario, value: string) =>
    patch(
      'altScenarios',
      form.altScenarios.map((a, i) => (i === index ? { ...a, [key]: value } : a)),
    );
  const removeAlt = (index: number) => patch('altScenarios', form.altScenarios.filter((_, i) => i !== index));

  const toggleField = (key: 'inputFields' | 'outputFields', value: string) => {
    const list = form[key];
    patch(key, list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  };

  const grouped = useMemo(() => {
    const map = new Map<string, FieldOption[]>();
    for (const o of fieldOptions) {
      const arr = map.get(o.entity) ?? [];
      arr.push(o);
      map.set(o.entity, arr);
    }
    return [...map.entries()];
  }, [fieldOptions]);

  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>
          {useCase.code} · редактор прецедента
        </h2>
        <div className="row">
          <button className="danger sm" onClick={remove} disabled={busy}>
            Удалить прецедент
          </button>
          <button className="ghost" onClick={onClose} aria-label="Закрыть">
            ✕
          </button>
        </div>
      </div>

      {error && (
        <div className="alert error" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      <div className="grid cols-2">
        <label className="field">
          <span>Код</span>
          <input value={form.code} onChange={(e) => patch('code', e.target.value)} />
        </label>
        <label className="field">
          <span>Актор</span>
          <input value={form.actor} onChange={(e) => patch('actor', e.target.value)} placeholder="Клиент, Диспетчер" />
        </label>
      </div>

      <label className="field">
        <span>Название прецедента *</span>
        <input value={form.title} onChange={(e) => patch('title', e.target.value)} />
      </label>

      <label className="field">
        <span>Предусловия</span>
        <textarea rows={2} value={form.preconditions} onChange={(e) => patch('preconditions', e.target.value)} />
      </label>

      <label className="field">
        <span>Основной сценарий (каждый шаг с новой строки)</span>
        <textarea rows={5} value={form.mainScenario} onChange={(e) => patch('mainScenario', e.target.value)} />
      </label>

      <label className="field">
        <span>Постусловие</span>
        <textarea rows={2} value={form.postcondition} onChange={(e) => patch('postcondition', e.target.value)} />
      </label>

      <div style={{ marginBottom: 10 }}>
        <div className="row between" style={{ marginBottom: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>Альтернативные сценарии</span>
          <button className="sm" onClick={addAlt}>
            + Альтернативный сценарий
          </button>
        </div>
        {form.altScenarios.length === 0 && <p className="muted small">Альтернативные сценарии не описаны.</p>}
        {form.altScenarios.map((a, i) => (
          <div
            key={i}
            style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 10, marginBottom: 8, background: '#f8fafc' }}
          >
            <div className="row between" style={{ marginBottom: 6 }}>
              <strong className="small">Сценарий {i + 1}</strong>
              <button className="ghost sm" onClick={() => removeAlt(i)}>
                Удалить
              </button>
            </div>
            <input
              placeholder="Условие (например: не заполнены обязательные поля)"
              value={a.condition}
              onChange={(e) => updateAlt(i, 'condition', e.target.value)}
              style={{ marginBottom: 6 }}
            />
            <textarea
              rows={2}
              placeholder="Действия системы"
              value={a.text}
              onChange={(e) => updateAlt(i, 'text', e.target.value)}
            />
          </div>
        ))}
      </div>

      <div className="grid cols-2" style={{ marginBottom: 12 }}>
        <div>
          <div className="small" style={{ fontWeight: 700, marginBottom: 6 }}>
            Входные данные прецедента
          </div>
          {grouped.length === 0 && <p className="muted small">Модель данных ещё не описана.</p>}
          {grouped.map(([entity, fields]) => (
            <div key={entity} style={{ marginBottom: 8 }}>
              <div className="muted small" style={{ fontWeight: 700 }}>
                {entity}
              </div>
              <div className="chip-list">
                {fields.map((f) => (
                  <label key={f.value} className="chip" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={form.inputFields.includes(f.value)}
                      onChange={() => toggleField('inputFields', f.value)}
                      style={{ width: 'auto' }}
                    />
                    {f.field}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div>
          <div className="small" style={{ fontWeight: 700, marginBottom: 6 }}>
            Выходные данные прецедента
          </div>
          {grouped.map(([entity, fields]) => (
            <div key={entity} style={{ marginBottom: 8 }}>
              <div className="muted small" style={{ fontWeight: 700 }}>
                {entity}
              </div>
              <div className="chip-list">
                {fields.map((f) => (
                  <label key={f.value} className="chip" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={form.outputFields.includes(f.value)}
                      onChange={() => toggleField('outputFields', f.value)}
                      style={{ width: 'auto' }}
                    />
                    {f.field}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="row end">
        <button className="primary" onClick={save} disabled={busy}>
          {busy && <span className="spinner" />}
          Сохранить прецедент
        </button>
      </div>
    </div>
  );
}

function ImportDiagramModal({
  projectId,
  onClose,
  onImported,
  onError,
}: {
  projectId: number;
  onClose: () => void;
  onImported: (added: number, skipped: number) => void;
  onError: (message: string) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const readFile = async (file: File) => {
    const content = await file.text();
    setText(content);
    setError(null);
  };

  const submit = async () => {
    if (!text.trim()) {
      setError('Выберите файл диаграммы или вставьте текст PlantUML');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ added: number; skipped: number }>(
        `/projects/${projectId}/use-cases/import-diagram`,
        { puml: text },
      );
      onImported(res.added, res.skipped);
    } catch (e) {
      const message =
        e instanceof ApiError
          ? e.code === 'BAD_REQUEST'
            ? 'Не удалось прочитать диаграмму: проверьте файл'
            : e.message
          : 'Не удалось прочитать диаграмму: проверьте файл';
      setError(message);
      onError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Загрузка диаграммы прецедентов"
      onClose={onClose}
      wide
      footer={
        <>
          <button onClick={onClose}>Отмена</button>
          <button className="primary" onClick={submit} disabled={busy}>
            {busy && <span className="spinner" />}
            Загрузить диаграмму
          </button>
        </>
      }
    >
      <p className="muted small" style={{ marginTop: 0 }}>
        Поддерживается файл PlantUML (.puml / .txt) или вставленный текст диаграммы. Прецеденты и акторы добавляются в
        таблицу, одинаковые названия не дублируются.
      </p>
      {error && (
        <div className="alert error" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}
      <div className="row" style={{ marginBottom: 10 }}>
        <button onClick={() => fileRef.current?.click()}>Выбрать файл</button>
        <input
          ref={fileRef}
          type="file"
          accept=".puml,.plantuml,.txt,text/plain"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void readFile(file);
          }}
        />
      </div>
      <textarea
        rows={12}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'@startuml\nleft to right direction\nactor Клиент\nrectangle "Система" {\n  Клиент --> (Создание заявки)\n}\n@enduml'}
        style={{ fontFamily: 'Consolas, monospace', fontSize: 12 }}
      />
    </Modal>
  );
}
