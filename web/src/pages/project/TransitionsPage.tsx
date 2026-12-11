import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../../api';
import { Empty, ErrorBox, Loading, useAsync } from '../../ui';
import { useProject } from './ProjectLayout';
import ZoomPane from '../../components/ZoomPane';
import type { Transition, UiWindow, UseCase } from '../../types';

interface NodePos {
  x: number;
  y: number;
}

const NODE_W = 150;
const NODE_H = 54;

/**
 * Раскладка окон на карте: сохранённые координаты (map_x, map_y) используются как есть,
 * для остальных окон ищется свободная ячейка сетки, чтобы узлы не перекрывались.
 */
function autoLayout(windows: UiWindow[]): Record<number, NodePos> {
  const positions: Record<number, NodePos> = {};
  const taken: NodePos[] = [];

  const collides = (p: NodePos) =>
    taken.some((t) => Math.abs(t.x - p.x) < NODE_W + 20 && Math.abs(t.y - p.y) < NODE_H + 20);

  for (const w of windows) {
    if (w.mapX !== null && w.mapY !== null) {
      positions[w.id] = { x: w.mapX, y: w.mapY };
      taken.push({ x: w.mapX, y: w.mapY });
    }
  }

  for (const w of windows) {
    if (positions[w.id]) continue;
    let spot: NodePos | null = null;
    for (let row = 0; row < 8 && !spot; row += 1) {
      for (let col = 0; col < 5 && !spot; col += 1) {
        const candidate = { x: 30 + col * (NODE_W + 30), y: 30 + row * (NODE_H + 40) };
        if (!collides(candidate)) spot = candidate;
      }
    }
    const finalSpot = spot ?? { x: 30, y: 30 + taken.length * (NODE_H + 40) };
    positions[w.id] = finalSpot;
    taken.push(finalSpot);
  }

  return positions;
}

export default function TransitionsPage() {
  const { project } = useProject();
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warn'; text: string } | null>(null);
  const [positions, setPositions] = useState<Record<number, NodePos>>({});
  const [selectedTransition, setSelectedTransition] = useState<number | null>(null);
  const [selectedWindow, setSelectedWindow] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [addFrom, setAddFrom] = useState<number | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: number; offsetX: number; offsetY: number } | null>(null);
  const scaleRef = useRef(1);

  const { data: windowsData, loading: loadingWindows, error: windowsError, reload: reloadWindows } = useAsync(
    () => api.get<{ items: UiWindow[] }>(`/projects/${project.id}/windows`),
    [project.id],
  );
  const { data: transitionsData, loading: loadingTransitions, error: transitionsError, reload: reloadTransitions } = useAsync(
    () => api.get<{ items: Transition[] }>(`/projects/${project.id}/transitions`),
    [project.id],
  );
  const { data: useCases } = useAsync(
    () => api.get<{ items: UseCase[] }>(`/projects/${project.id}/use-cases`),
    [project.id],
  );

  const windows = windowsData?.items ?? [];
  const transitions = transitionsData?.items ?? [];

  useEffect(() => {
    if (!windows.length) return;
    setPositions((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      return autoLayout(windows);
    });
  }, [windows]);

  // размеры рабочего поля карты: по самому правому/нижнему узлу + запас
  const canvasSize = useMemo(() => {
    const list = Object.values(positions);
    const maxX = list.reduce((acc, p) => Math.max(acc, p.x), 0);
    const maxY = list.reduce((acc, p) => Math.max(acc, p.y), 0);
    return {
      w: Math.max(560, maxX + NODE_W + 80),
      h: Math.max(360, maxY + NODE_H + 80),
    };
  }, [positions]);
  const canvasW = canvasSize.w;
  const canvasH = canvasSize.h;

  const onMouseDown = (e: React.MouseEvent, id: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const scale = scaleRef.current || 1;
    const pos = positions[id] ?? { x: 0, y: 0 };
    dragRef.current = {
      id,
      offsetX: (e.clientX - rect.left) / scale - pos.x,
      offsetY: (e.clientY - rect.top) / scale - pos.y,
    };
    setSelectedWindow(id);
    if (adding && addFrom === null) setAddFrom(id);
  };

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!drag || !rect) return;
      const scale = scaleRef.current || 1;
      const x = Math.max(0, Math.min(canvasW - NODE_W, (e.clientX - rect.left) / scale - drag.offsetX));
      const y = Math.max(0, Math.min(canvasH - NODE_H, (e.clientY - rect.top) / scale - drag.offsetY));
      setPositions((prev) => ({ ...prev, [drag.id]: { x, y } }));
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [canvasW, canvasH]);

  const saveMap = async () => {
    try {
      await api.post(`/projects/${project.id}/windows/layout`, {
        positions: Object.entries(positions).map(([id, p]) => ({ id: Number(id), x: Math.round(p.x), y: Math.round(p.y) })),
      });
      reloadWindows();
      setNotice({ tone: 'success', text: 'Карта переходов сохранена' });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось сохранить карту' });
    }
  };

  const startAdd = () => {
    setAdding(true);
    setAddFrom(null);
    setNotice({ tone: 'warn', text: 'Выберите исходное окно на карте, затем целевое окно' });
  };

  const onWindowClick = useCallback(
    (id: number) => {
      if (!adding) return;
      if (addFrom === null) {
        setAddFrom(id);
        setNotice({ tone: 'warn', text: 'Теперь выберите целевое окно' });
        return;
      }
      if (addFrom === id) return;
      const from = windows.find((w) => w.id === addFrom);
      const to = windows.find((w) => w.id === id);
      if (!from || !to) return;
      const action = window.prompt(`Действие перехода «${from.name}» → «${to.name}»`, 'Нажатие кнопки');
      if (!action?.trim()) {
        setNotice({ tone: 'error', text: 'Укажите действие перехода' });
        setAdding(false);
        setAddFrom(null);
        return;
      }
      api
        .post<Transition>(`/projects/${project.id}/transitions`, {
          fromWindowId: addFrom,
          toWindowId: id,
          action: action.trim(),
        })
        .then((created) => {
          reloadTransitions();
          setSelectedTransition(created.id);
          setNotice({ tone: 'success', text: 'Переход добавлен. Укажите прецедент и условие в панели справа.' });
        })
        .catch((e) => setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Не удалось добавить переход' }))
        .finally(() => {
          setAdding(false);
          setAddFrom(null);
        });
    },
    [adding, addFrom, project.id, reloadTransitions, windows],
  );

  const selected = transitions.find((t) => t.id === selectedTransition) ?? null;

  const lines = useMemo(() => {
    return transitions
      .map((t) => {
        const from = positions[t.fromWindowId];
        const to = positions[t.toWindowId];
        if (!from || !to) return null;
        const x1 = from.x + 60;
        const y1 = from.y + 18;
        const x2 = to.x + 60;
        const y2 = to.y + 18;
        return { id: t.id, x1, y1, x2, y2, active: t.id === selectedTransition };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [transitions, positions, selectedTransition]);

  if (loadingWindows || loadingTransitions) return <Loading />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Карта переходов</h1>
          <div className="sub">Перетащите окна на рабочее поле, соедините переходами и сохраните карту</div>
        </div>
        <div className="actions">
          <button onClick={startAdd} disabled={windows.length < 2}>
            + Добавить переход
          </button>
          <button className="primary" onClick={saveMap}>
            Сохранить карту
          </button>
        </div>
      </div>

      {notice && (
        <div className={`alert ${notice.tone}`} style={{ marginBottom: 14 }}>
          {notice.text}
        </div>
      )}
      <ErrorBox message={windowsError ?? transitionsError} />

      {windows.length === 0 ? (
        <Empty title="Нет окон для карты переходов" hint="Сначала добавьте окна в разделе «Окна»." />
      ) : (
        <div className="split wide-left">
          <ZoomPane
            contentWidth={canvasW}
            contentHeight={canvasH}
            viewportHeight="clamp(380px, 54vh, 580px)"
            hint="Колесо — масштаб, перетаскивание узла — перемещение окна, фона — сдвиг"
            onScaleChange={(s) => {
              scaleRef.current = s;
            }}
          >
            <div className="map-canvas" ref={canvasRef} style={{ width: canvasW, height: canvasH }}>
              <svg className="map-svg" width={canvasW} height={canvasH}>
                <defs>
                  <marker id="trArrow" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto">
                    <path d="M0,0 L10,5 L0,10 z" fill="#64748b" />
                  </marker>
                  <marker id="trArrowActive" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto">
                    <path d="M0,0 L10,5 L0,10 z" fill="#2563eb" />
                  </marker>
                </defs>
                {lines.map((l) => (
                  <line
                    key={l.id}
                    x1={l.x1}
                    y1={l.y1}
                    x2={l.x2}
                    y2={l.y2}
                    stroke={l.active ? '#2563eb' : '#64748b'}
                    strokeWidth={l.active ? 2.2 : 1.5}
                    markerEnd={l.active ? 'url(#trArrowActive)' : 'url(#trArrow)'}
                  />
                ))}
              </svg>

              {windows.map((w) => {
                const pos = positions[w.id] ?? { x: 20, y: 20 };
                const isSource = addFrom === w.id;
                return (
                  <div
                    key={w.id}
                    data-nopan
                    className={`map-node${selectedWindow === w.id ? ' selected' : ''}`}
                    style={{
                      left: pos.x,
                      top: pos.y,
                      borderLeftColor: isSource ? '#f59e0b' : '#2563eb',
                      background: isSource ? '#fffbeb' : '#fff',
                    }}
                    onMouseDown={(e) => onMouseDown(e, w.id)}
                    onClick={() => onWindowClick(w.id)}
                    title="Перетащите, чтобы переместить окно"
                  >
                    {w.name}
                  </div>
                );
              })}
            </div>
          </ZoomPane>

          <div className="card">
            {selected ? (
              <TransitionEditor
                key={selected.id}
                transition={selected}
                useCases={useCases?.items ?? []}
                onSaved={() => {
                  reloadTransitions();
                  setNotice({ tone: 'success', text: 'Переход сохранён' });
                }}
                onDeleted={() => {
                  setSelectedTransition(null);
                  reloadTransitions();
                  setNotice({ tone: 'success', text: 'Переход удалён' });
                }}
                onError={(message) => setNotice({ tone: 'error', text: message })}
              />
            ) : (
              <>
                <h3>Переходы ({transitions.length})</h3>
                {transitions.length === 0 ? (
                  <p className="muted small">Переходы не описаны. Нажмите «+ Добавить переход».</p>
                ) : (
                  <div className="stack">
                    {transitions.map((t) => (
                      <button
                        key={t.id}
                        className="sm"
                        style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                        onClick={() => setSelectedTransition(t.id)}
                      >
                        <span>
                          {t.fromWindowName} → {t.toWindowName}
                          <br />
                          <span className="muted" style={{ fontWeight: 500, fontSize: 11 }}>
                            {t.action}
                            {t.condition ? `, если ${t.condition}` : ''}
                            {t.useCaseId ? '' : ' · без прецедента'}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function TransitionEditor({
  transition,
  useCases,
  onSaved,
  onDeleted,
  onError,
}: {
  transition: Transition;
  useCases: UseCase[];
  onSaved: () => void;
  onDeleted: () => void;
  onError: (message: string) => void;
}) {
  const [form, setForm] = useState({
    action: transition.action,
    condition: transition.condition,
    useCaseId: transition.useCaseId ?? ('' as number | ''),
  });
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!form.action.trim()) {
      onError('Укажите действие перехода');
      return;
    }
    setBusy(true);
    try {
      await api.put(`/transitions/${transition.id}`, {
        action: form.action.trim(),
        condition: form.condition.trim() || null,
        useCaseId: form.useCaseId === '' ? null : form.useCaseId,
      });
      onSaved();
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Не удалось сохранить переход');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm('Удалить переход?')) return;
    setBusy(true);
    try {
      await api.del(`/transitions/${transition.id}`);
      onDeleted();
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Не удалось удалить переход');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h3>Переход</h3>
      <p className="muted small" style={{ marginTop: 0 }}>
        {transition.fromWindowName} → {transition.toWindowName}
      </p>
      <label className="field">
        <span>Действие *</span>
        <input value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value })} />
      </label>
      <label className="field">
        <span>Условие (если одно действие ведёт в разные окна)</span>
        <input
          value={form.condition}
          onChange={(e) => setForm({ ...form, condition: e.target.value })}
          placeholder="необязательно"
        />
      </label>
      <label className="field">
        <span>Прецедент</span>
        <select
          value={form.useCaseId}
          onChange={(e) => setForm({ ...form, useCaseId: e.target.value === '' ? '' : Number(e.target.value) })}
        >
          <option value="">— не указан —</option>
          {useCases.map((uc) => (
            <option key={uc.id} value={uc.id}>
              {uc.code} {uc.title}
            </option>
          ))}
        </select>
      </label>
      <div className="row between">
        <button className="danger sm" onClick={remove} disabled={busy}>
          Удалить переход
        </button>
        <button className="primary sm" onClick={save} disabled={busy}>
          {busy && <span className="spinner" />}
          Сохранить
        </button>
      </div>
    </>
  );
}
