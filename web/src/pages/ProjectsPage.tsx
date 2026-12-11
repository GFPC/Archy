import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { Badge, Empty, ErrorBox, Loading, Modal, formatDate, plural, useAsync } from '../ui';
import { ARCH_LABEL, MODEL_STATUS_LABEL, type ProjectCard, type ProjectOptions } from '../types';

export default function ProjectsPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const { data, loading, error, reload } = useAsync(
    () => api.get<{ items: ProjectCard[] }>(`/projects${query ? `?search=${encodeURIComponent(query)}` : ''}`),
    [query],
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Главная панель управления</h1>
          <div className="sub">Проекты, модели ТЗ которых используются для генерации каркаса и верификации кода</div>
        </div>
        <div className="actions">
          <button className="primary" onClick={() => setCreateOpen(true)}>
            + Новый проект
          </button>
        </div>
      </div>

      <form
        className="row"
        style={{ marginBottom: 18 }}
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(search.trim());
        }}
      >
        <input
          style={{ maxWidth: 340 }}
          placeholder="Поиск проекта по названию"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="submit">Найти</button>
        {(query || search) && (
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setSearch('');
              setQuery('');
            }}
          >
            Очистить поиск
          </button>
        )}
      </form>

      <ErrorBox message={error} />

      {loading ? (
        <Loading />
      ) : !data || data.items.length === 0 ? (
        <Empty
          title="Проекты не найдены"
          hint={query ? 'Измените поисковый запрос или очистите поиск.' : 'Создайте первый проект и заполните модель ТЗ.'}
          action={
            query ? (
              <button
                onClick={() => {
                  setSearch('');
                  setQuery('');
                }}
              >
                Очистить поиск
              </button>
            ) : (
              <button className="primary" onClick={() => setCreateOpen(true)}>
                + Новый проект
              </button>
            )
          }
        />
      ) : (
        <div className="grid cols-3">
          {data.items.map((p) => (
            <article key={p.id} className="project-card">
              <div className="row between">
                <h3>{p.name}</h3>
                <Badge tone={p.modelStatus === 'READY' ? 'ok' : p.modelStatus === 'DRAFT' ? 'warn' : 'neutral'}>
                  {MODEL_STATUS_LABEL[p.modelStatus]}
                </Badge>
              </div>
              {p.description && <p className="muted small">{p.description}</p>}
              <div className="meta">
                <span>{ARCH_LABEL[p.archPattern]}</span>
                <span>{p.backendStack}</span>
                <span>{p.frontendStack}</span>
                {p.llmModelName && <span>LLM: {p.llmModelName}</span>}
              </div>
              <div className="meta">
                <span>
                  {p.useCasesCount} {plural(p.useCasesCount, 'прецедент', 'прецедента', 'прецедентов')}
                </span>
                <span>{p.windowsCount} окон</span>
                <span>{p.entitiesCount} сущностей</span>
              </div>
              <div className="meta">
                <span>Каркас: {p.filesCount} файлов</span>
                <span>
                  Верификация:{' '}
                  {p.verificationRate === null ? (
                    'не выполнялась'
                  ) : (
                    <strong style={{ color: p.verificationRate >= 80 ? '#047857' : '#b45309' }}>
                      {p.verificationRate}%
                    </strong>
                  )}
                </span>
                <span>Обновлён: {formatDate(p.updatedAt)}</span>
              </div>
              <div className="row end" style={{ marginTop: 'auto' }}>
                <button className="primary" onClick={() => navigate(`/projects/${p.id}/use-cases`)}>
                  Открыть →
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {createOpen && <CreateProjectModal onClose={() => setCreateOpen(false)} onCreated={reload} />}
    </>
  );
}

function CreateProjectModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const navigate = useNavigate();
  const { data: options, loading } = useAsync(() => api.get<ProjectOptions>('/projects/options'), []);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [archPattern, setArchPattern] = useState('CLEAN_ARCHITECTURE');
  const [backendStack, setBackendStack] = useState('');
  const [frontendStack, setFrontendStack] = useState('');
  const [llmModelId, setLlmModelId] = useState<number | ''>('');
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim()) {
      setNameError(true);
      setError('Введите наименование проекта');
      return;
    }
    if (!backendStack) {
      setError('Выберите стек бэкенда');
      return;
    }
    if (!frontendStack) {
      setError('Выберите стек фронтенда');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const project = await api.post<{ id: number }>('/projects', {
        name: name.trim(),
        description: description.trim() || null,
        archPattern,
        backendStack,
        frontendStack,
        llmModelId: llmModelId === '' ? null : llmModelId,
      });
      onCreated();
      onClose();
      navigate(`/projects/${project.id}/use-cases`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Не удалось создать проект');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Создание нового проекта"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Отмена</button>
          <button className="primary" onClick={submit} disabled={busy}>
            {busy && <span className="spinner" />}
            Создать проект и перейти к редактированию ТЗ
          </button>
        </>
      }
    >
      {loading ? (
        <Loading />
      ) : (
        <>
          {error && (
            <div className="alert error" style={{ marginBottom: 14 }}>
              {error}
            </div>
          )}
          <label className="field">
            <span>Название системы / проекта *</span>
            <input
              value={name}
              className={nameError ? 'invalid' : ''}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(false);
              }}
              placeholder="Сервис доставки заказов"
            />
          </label>
          <label className="field">
            <span>Описание</span>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
          </label>
          <label className="field">
            <span>Архитектурный шаблон</span>
            <select value={archPattern} onChange={(e) => setArchPattern(e.target.value)}>
              {(options?.archPatterns ?? []).map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          <div className="grid cols-2">
            <label className="field">
              <span>Стек бэкенда *</span>
              <select value={backendStack} onChange={(e) => setBackendStack(e.target.value)}>
                <option value="">— выберите —</option>
                {(options?.backendStacks ?? []).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Стек фронтенда *</span>
              <select value={frontendStack} onChange={(e) => setFrontendStack(e.target.value)}>
                <option value="">— выберите —</option>
                {(options?.frontendStacks ?? []).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            <span>Языковая модель</span>
            <select
              value={llmModelId}
              onChange={(e) => setLlmModelId(e.target.value === '' ? '' : Number(e.target.value))}
            >
              <option value="">— не выбрана —</option>
              {(options?.llmModels ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.providerName} — {m.modelName}
                  {m.status === 'ISSUES' ? ' (сбой)' : ''}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    </Modal>
  );
}
