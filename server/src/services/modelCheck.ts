import { json, query } from '../db.js';
import type { AltScenario, EntityField, ModelCheckItem, ModelCheckResult } from '../types.js';

interface UseCaseRow {
  id: number;
  code: string;
  title: string;
  actor: string;
  preconditions: string | null;
  main_scenario: string | null;
  postcondition: string | null;
  alt_scenarios: unknown;
  input_fields: unknown;
  output_fields: unknown;
  status: string;
}

interface WindowRow {
  id: number;
  name: string;
  use_case_ids: unknown;
  map_x: number | null;
  map_y: number | null;
}

interface TransitionRow {
  id: number;
  from_window_id: number;
  to_window_id: number;
  action: string;
  transition_condition: string | null;
  use_case_id: number | null;
  from_name: string;
  to_name: string;
}

interface EntityRow {
  id: number;
  name: string;
  description: string | null;
  fields: unknown;
}

export interface ModelSnapshot {
  useCases: UseCaseRow[];
  windows: WindowRow[];
  transitions: TransitionRow[];
  entities: EntityRow[];
}

export async function loadModel(projectId: number): Promise<ModelSnapshot> {
  const [useCases, windows, transitions, entities] = await Promise.all([
    query<UseCaseRow>(
      `SELECT id, code, title, actor, preconditions, main_scenario, postcondition,
              alt_scenarios, input_fields, output_fields, status
         FROM use_cases WHERE project_id = ? ORDER BY code`,
      [projectId],
    ),
    query<WindowRow>('SELECT id, name, use_case_ids, map_x, map_y FROM ui_windows WHERE project_id = ? ORDER BY id', [
      projectId,
    ]),
    query<TransitionRow>(
      `SELECT t.id, t.from_window_id, t.to_window_id, t.action, t.transition_condition, t.use_case_id,
              f.name AS from_name, w.name AS to_name
         FROM window_transitions t
         JOIN ui_windows f ON f.id = t.from_window_id
         JOIN ui_windows w ON w.id = t.to_window_id
        WHERE f.project_id = ? ORDER BY t.id`,
      [projectId],
    ),
    query<EntityRow>('SELECT id, name, description, fields FROM data_entities WHERE project_id = ? ORDER BY name', [projectId]),
  ]);
  return { useCases, windows, transitions, entities };
}

/** Полнота описания прецедента: предусловия, основной сценарий, постусловие. */
export function isUseCaseComplete(uc: UseCaseRow): boolean {
  const alt = json<AltScenario[]>(uc.alt_scenarios, []);
  return Boolean(
    uc.preconditions?.trim() &&
      uc.main_scenario?.trim() &&
      uc.postcondition?.trim() &&
      Array.isArray(alt) &&
      alt.length >= 0,
  );
}

/** Статус строки «Заполнен» / «Черновик» (п. 1.4). */
export function computeUseCaseStatus(uc: Omit<UseCaseRow, 'status'>): 'DRAFT' | 'FILLED' {
  return isUseCaseComplete({ ...uc, status: 'DRAFT' } as UseCaseRow) ? 'FILLED' : 'DRAFT';
}

function fieldRefs(uc: UseCaseRow): string[] {
  const inp = json<string[]>(uc.input_fields, []);
  const out = json<string[]>(uc.output_fields, []);
  return [...inp, ...out].filter((f) => typeof f === 'string' && f.includes('.'));
}

/** Проверка полноты модели ТЗ (п. 1.8). */
export function checkModel(snapshot: ModelSnapshot): ModelCheckResult {
  const items: ModelCheckItem[] = [];
  const { useCases, windows, transitions, entities } = snapshot;

  // 1. Наличие прецедентов — критично
  if (useCases.length === 0) {
    items.push({
      key: 'use-cases-exist',
      title: 'Наличие прецедентов',
      status: 'CRITICAL',
      message: 'В модели нет ни одного прецедента',
      detail: 'Добавьте прецеденты в разделе «Прецеденты».',
    });
  } else {
    items.push({
      key: 'use-cases-exist',
      title: 'Наличие прецедентов',
      status: 'PASS',
      message: `Прецедентов в модели: ${useCases.length}`,
    });
  }

  // 2. Обязательные поля прецедентов
  const incomplete = useCases.filter((uc) => !isUseCaseComplete(uc));
  items.push(
    incomplete.length === 0
      ? {
          key: 'use-cases-filled',
          title: 'Обязательные поля прецедентов',
          status: 'PASS',
          message: 'У всех прецедентов заполнены предусловия, основной сценарий и постусловие',
        }
      : {
          key: 'use-cases-filled',
          title: 'Обязательные поля прецедентов',
          status: 'WARN',
          message: `Не заполнены обязательные поля: ${incomplete.length}`,
          detail: incomplete.map((u) => `${u.code} ${u.title}`).join('; '),
        },
  );

  // 3. У каждого прецедента есть окно
  const windowUseCases = new Set<number>();
  for (const w of windows) for (const id of json<number[]>(w.use_case_ids, [])) windowUseCases.add(Number(id));
  const withoutWindow = useCases.filter((uc) => !windowUseCases.has(Number(uc.id)));
  items.push(
    withoutWindow.length === 0
      ? {
          key: 'use-cases-have-window',
          title: 'Прецеденты связаны с окнами',
          status: 'PASS',
          message: 'Каждый прецедент выполняется хотя бы в одном окне',
        }
      : {
          key: 'use-cases-have-window',
          title: 'Прецеденты связаны с окнами',
          status: 'WARN',
          message: `Прецеденты без окна: ${withoutWindow.length}`,
          detail: withoutWindow.map((u) => `${u.code} ${u.title}`).join('; '),
        },
  );

  // 4. Доступность окон по карте переходов — критично для недостижимых окон
  if (windows.length === 0) {
    items.push({
      key: 'windows-reachable',
      title: 'Достижимость окон',
      status: 'WARN',
      message: 'Окна не описаны, карта переходов пуста',
      detail: 'Добавьте окна в разделе «Окна» и свяжите их переходами.',
    });
  } else {
    const unreachable = findUnreachableWindows(windows, transitions);
    items.push(
      unreachable.length === 0
        ? {
            key: 'windows-reachable',
            title: 'Достижимость окон',
            status: 'PASS',
            message: `Все окна достижимы по карте переходов (${windows.length})`,
          }
        : {
            key: 'windows-reachable',
            title: 'Достижимость окон',
            status: 'CRITICAL',
            message: `Недостижимые окна: ${unreachable.length}`,
            detail: unreachable.join('; '),
          },
    );
  }

  // 5. Каждый переход связан с прецедентом и имеет действие
  const badTransitions = transitions.filter((t) => !t.use_case_id || !t.action?.trim());
  items.push(
    transitions.length === 0
      ? {
          key: 'transitions-linked',
          title: 'Переходы связаны с прецедентами',
          status: windows.length > 1 ? 'WARN' : 'PASS',
          message: windows.length > 1 ? 'Переходы между окнами не описаны' : 'Переходы не требуются',
        }
      : badTransitions.length === 0
        ? {
            key: 'transitions-linked',
            title: 'Переходы связаны с прецедентами',
            status: 'PASS',
            message: `Все переходы связаны с прецедентом и имеют действие (${transitions.length})`,
          }
        : {
            key: 'transitions-linked',
            title: 'Переходы связаны с прецедентами',
            status: 'WARN',
            message: `Переходы без прецедента или действия: ${badTransitions.length}`,
            detail: badTransitions.map((t) => `${t.from_name} → ${t.to_name} (${t.action || 'без действия'})`).join('; '),
          },
  );

  // 6. Модель данных — критично при отсутствии
  if (entities.length === 0) {
    items.push({
      key: 'entities-exist',
      title: 'Модель данных',
      status: 'CRITICAL',
      message: 'Модель данных не описана',
      detail: 'Добавьте сущности и поля в разделе «Данные».',
    });
  } else {
    items.push({
      key: 'entities-exist',
      title: 'Модель данных',
      status: 'PASS',
      message: `Сущностей в модели данных: ${entities.length}`,
    });
  }

  // 7. Входные и выходные поля прецедентов присутствуют в модели данных
  const known = new Set<string>();
  for (const e of entities) {
    for (const f of json<EntityField[]>(e.fields, [])) known.add(`${e.name}.${f.name}`);
  }
  const missingRefs: string[] = [];
  for (const uc of useCases) {
    for (const ref of fieldRefs(uc)) {
      if (!known.has(ref)) missingRefs.push(`${uc.code}: ${ref}`);
    }
  }
  items.push(
    missingRefs.length === 0
      ? {
          key: 'fields-in-model',
          title: 'Данные прецедентов описаны в модели данных',
          status: 'PASS',
          message: 'Все входные и выходные поля прецедентов найдены в модели данных',
        }
      : {
          key: 'fields-in-model',
          title: 'Данные прецедентов описаны в модели данных',
          status: 'WARN',
          message: `Поля не найдены в модели данных: ${missingRefs.length}`,
          detail: missingRefs.join('; '),
        },
  );

  // 8. Ограничения и валидация полей
  const noConstraints = entities.flatMap((e) =>
    json<EntityField[]>(e.fields, [])
      .filter((f) => !f.constraints?.trim() && !/ссылк|reference/i.test(f.type ?? ''))
      .map((f) => `${e.name}.${f.name}`),
  );
  items.push(
    noConstraints.length === 0
      ? {
          key: 'fields-constraints',
          title: 'Ограничения полей',
          status: 'PASS',
          message: 'У всех полей модели данных заданы ограничения',
        }
      : {
          key: 'fields-constraints',
          title: 'Ограничения полей',
          status: 'WARN',
          message: `Поля без ограничений: ${noConstraints.length}`,
          detail: noConstraints.join('; '),
        },
  );

  const criticalCount = items.filter((i) => i.status === 'CRITICAL').length;
  const warningCount = items.filter((i) => i.status === 'WARN').length;
  return {
    criticalCount,
    warningCount,
    passedCount: items.filter((i) => i.status === 'PASS').length,
    items,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Недостижимые окна: обход в ширину от точек входа (окна без входящих переходов).
 * Изолированное окно без переходов недостижимо, если в модели больше одного окна:
 * карта должна описывать путь до каждого окна.
 */
export function findUnreachableWindows(windows: WindowRow[], transitions: TransitionRow[]): string[] {
  if (windows.length === 0) return [];
  const incoming = new Set(transitions.map((t) => Number(t.to_window_id)));
  const outgoing = new Set(transitions.map((t) => Number(t.from_window_id)));

  const isolated = windows.filter(
    (w) => !incoming.has(Number(w.id)) && !outgoing.has(Number(w.id)) && windows.length > 1,
  );
  const entries = windows.filter((w) => !incoming.has(Number(w.id)) && outgoing.has(Number(w.id)));

  // Точки входа — окна, в которые нет переходов. Если их нет, навигация замкнута
  // в циклы (каталог <-> формы): тогда отправной точкой считаем самый крупный
  // связный кусок графа. Выбор не зависит от порядка создания окон, в отличие
  // от «первого окна»: иначе точка входа зависела бы от того, какое окно завели первым.
  const starts = entries.length
    ? entries
    : transitions.length > 0
      ? mainComponent(windows, transitions)
      : windows.length === 1
        ? [windows[0]!]
        : [];

  const adjacency = new Map<number, number[]>();
  for (const t of transitions) {
    const from = Number(t.from_window_id);
    const list = adjacency.get(from) ?? [];
    list.push(Number(t.to_window_id));
    adjacency.set(from, list);
  }

  const visited = new Set<number>();
  const queue = starts.map((w) => Number(w.id));
  while (queue.length) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const next of adjacency.get(id) ?? []) if (!visited.has(next)) queue.push(next);
  }

  const unreachable = new Set(isolated.map((w) => Number(w.id)));
  for (const w of windows) if (!visited.has(Number(w.id))) unreachable.add(Number(w.id));

  return windows.filter((w) => unreachable.has(Number(w.id))).map((w) => w.name);
}

/**
 * Самый крупный связный кусок графа переходов (связность считается без учёта
 * направления). При равном размере берётся кусок с наименьшим id окна — результат
 * не зависит от порядка перечисления окон.
 */
function mainComponent(windows: WindowRow[], transitions: TransitionRow[]): WindowRow[] {
  const byId = new Map(windows.map((w) => [Number(w.id), w]));
  const neighbours = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    neighbours.set(a, [...(neighbours.get(a) ?? []), b]);
    neighbours.set(b, [...(neighbours.get(b) ?? []), a]);
  };
  for (const t of transitions) {
    const from = Number(t.from_window_id);
    const to = Number(t.to_window_id);
    if (byId.has(from) && byId.has(to) && from !== to) link(from, to);
  }

  const seen = new Set<number>();
  let best: number[] = [];
  for (const w of windows) {
    const start = Number(w.id);
    if (seen.has(start)) continue;
    const group: number[] = [];
    const queue = [start];
    while (queue.length) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      group.push(id);
      for (const next of neighbours.get(id) ?? []) if (!seen.has(next)) queue.push(next);
    }
    const bestMin = best.length ? Math.min(...best) : Number.POSITIVE_INFINITY;
    if (group.length > best.length || (group.length === best.length && Math.min(...group) < bestMin)) {
      best = group;
    }
  }
  return best.map((id) => byId.get(id)!).filter(Boolean);
}
