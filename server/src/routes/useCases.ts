import { Router } from 'express';
import { z } from 'zod';
import { assertProjectAccess, authenticate } from '../auth.js';
import { insert, json, query, queryOne, run } from '../db.js';
import { ApiError, asyncHandler, idParam, parseBody } from '../http.js';
import { buildUseCaseDiagram, nextUseCaseCode, parseUseCaseDiagram } from '../services/plantuml.js';
import { computeUseCaseStatus } from '../services/modelCheck.js';
import {
  classifyUseCaseChange,
  clearStale,
  markStale,
  staleMarksForChange,
  staleMarksForMembership,
  type UseCaseState,
} from '../services/staleness.js';
import type { AltScenario } from '../types.js';

export const useCasesRouter = Router();
useCasesRouter.use(authenticate);

const altSchema = z.object({
  condition: z.string().trim().max(500).default(''),
  text: z.string().trim().max(2000).default(''),
});

const useCaseSchema = z.object({
  code: z.string().trim().max(50).optional(),
  title: z.string().trim().min(1, 'Укажите название прецедента').max(255),
  actor: z.string().trim().min(1, 'Укажите актора').max(100),
  preconditions: z.string().max(4000).optional().nullable(),
  mainScenario: z.string().max(8000).optional().nullable(),
  postcondition: z.string().max(4000).optional().nullable(),
  altScenarios: z.array(altSchema).max(20).optional(),
  inputFields: z.array(z.string().max(120)).max(200).optional(),
  outputFields: z.array(z.string().max(120)).max(200).optional(),
  selectedForScaffolding: z.boolean().optional(),
});

interface Row {
  id: number;
  project_id: number;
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
  selected_for_scaffolding: number;
  updated_at: Date;
}

function mapUseCase(r: Row) {
  return {
    id: Number(r.id),
    projectId: Number(r.project_id),
    code: r.code,
    title: r.title,
    actor: r.actor,
    preconditions: r.preconditions ?? '',
    mainScenario: r.main_scenario ?? '',
    postcondition: r.postcondition ?? '',
    altScenarios: json<AltScenario[]>(r.alt_scenarios, []),
    inputFields: json<string[]>(r.input_fields, []),
    outputFields: json<string[]>(r.output_fields, []),
    status: r.status,
    selectedForScaffolding: Boolean(r.selected_for_scaffolding),
    updatedAt: r.updated_at,
  };
}

function stateOf(r: Row): UseCaseState {
  return {
    code: r.code,
    title: r.title,
    actor: r.actor,
    preconditions: r.preconditions ?? '',
    mainScenario: r.main_scenario ?? '',
    postcondition: r.postcondition ?? '',
    altScenarios: json<AltScenario[]>(r.alt_scenarios, []),
    inputFields: json<string[]>(r.input_fields, []),
    outputFields: json<string[]>(r.output_fields, []),
  };
}

/** Код и название прецедента уникальны в проекте без учёта регистра. Проверяется только то, что меняется. */
async function assertUnique(
  projectId: number,
  next: { code: string; title: string },
  current?: { id: number; code: string; title: string },
) {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!current || !same(current.code, next.code)) {
    const dup = await queryOne<{ id: number }>(
      'SELECT id FROM use_cases WHERE project_id = ? AND LOWER(code) = LOWER(?) AND id <> ?',
      [projectId, next.code.trim(), current?.id ?? 0],
    );
    if (dup) throw ApiError.conflict(`Прецедент с кодом ${next.code.trim()} уже существует`, { field: 'code' });
  }
  if (!current || !same(current.title, next.title)) {
    const dup = await queryOne<{ id: number }>(
      'SELECT id FROM use_cases WHERE project_id = ? AND LOWER(title) = LOWER(?) AND id <> ?',
      [projectId, next.title.trim(), current?.id ?? 0],
    );
    if (dup) throw ApiError.conflict('Прецедент с таким названием уже существует', { field: 'title' });
  }
}

async function loadUseCase(id: number): Promise<Row> {
  const row = await queryOne<Row>('SELECT * FROM use_cases WHERE id = ?', [id]);
  if (!row) throw ApiError.notFound('Прецедент не найден');
  return row;
}

/** Список прецедентов проекта (п. 1.4). */
useCasesRouter.get(
  '/projects/:projectId/use-cases',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const rows = await query<Row>('SELECT * FROM use_cases WHERE project_id = ? ORDER BY code', [projectId]);
    res.json({ items: rows.map(mapUseCase) });
  }),
);

useCasesRouter.post(
  '/projects/:projectId/use-cases',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const body = parseBody(useCaseSchema, req.body);

    const existing = await query<{ code: string }>('SELECT code FROM use_cases WHERE project_id = ?', [projectId]);
    const code = body.code?.trim() || nextUseCaseCode(existing.map((e) => e.code));
    await assertUnique(projectId, { code, title: body.title });

    const alt = body.altScenarios ?? [];
    const status = computeUseCaseStatus({
      code,
      title: body.title,
      actor: body.actor,
      preconditions: body.preconditions ?? null,
      main_scenario: body.mainScenario ?? null,
      postcondition: body.postcondition ?? null,
      alt_scenarios: alt,
      input_fields: body.inputFields ?? [],
      output_fields: body.outputFields ?? [],
    } as never);

    const id = await insert(
      `INSERT INTO use_cases
         (project_id, code, title, actor, preconditions, main_scenario, postcondition, alt_scenarios,
          input_fields, output_fields, status, selected_for_scaffolding)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        projectId,
        code,
        body.title,
        body.actor,
        body.preconditions ?? null,
        body.mainScenario ?? null,
        body.postcondition ?? null,
        JSON.stringify(alt),
        JSON.stringify(body.inputFields ?? []),
        JSON.stringify(body.outputFields ?? []),
        status,
        body.selectedForScaffolding === false ? 0 : 1,
      ],
    );

    await syncProjectModelStatus(projectId);
    await markStale(projectId, staleMarksForMembership('added', code));
    res.status(201).json(mapUseCase(await loadUseCase(id)));
  }),
);

useCasesRouter.put(
  '/use-cases/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const row = await loadUseCase(id);
    await assertProjectAccess(req, row.project_id);
    const body = parseBody(useCaseSchema.partial(), req.body);
    if (body.code !== undefined && !body.code.trim()) {
      throw ApiError.badRequest('Укажите код прецедента', { field: 'code' });
    }
    await assertUnique(
      row.project_id,
      { code: body.code ?? row.code, title: body.title ?? row.title },
      { id, code: row.code, title: row.title },
    );

    const alt = body.altScenarios ?? json<AltScenario[]>(row.alt_scenarios, []);
    const status = computeUseCaseStatus({
      code: body.code ?? row.code,
      title: body.title ?? row.title,
      actor: body.actor ?? row.actor,
      preconditions: body.preconditions !== undefined ? body.preconditions : row.preconditions,
      main_scenario: body.mainScenario !== undefined ? body.mainScenario : row.main_scenario,
      postcondition: body.postcondition !== undefined ? body.postcondition : row.postcondition,
      alt_scenarios: alt,
      input_fields: body.inputFields ?? json<string[]>(row.input_fields, []),
      output_fields: body.outputFields ?? json<string[]>(row.output_fields, []),
    } as never);

    await run(
      `UPDATE use_cases SET code = ?, title = ?, actor = ?, preconditions = ?, main_scenario = ?,
              postcondition = ?, alt_scenarios = ?, input_fields = ?, output_fields = ?,
              status = ?, selected_for_scaffolding = ?
        WHERE id = ?`,
      [
        body.code ?? row.code,
        body.title ?? row.title,
        body.actor ?? row.actor,
        body.preconditions !== undefined ? body.preconditions : row.preconditions,
        body.mainScenario !== undefined ? body.mainScenario : row.main_scenario,
        body.postcondition !== undefined ? body.postcondition : row.postcondition,
        JSON.stringify(alt),
        JSON.stringify(body.inputFields ?? json<string[]>(row.input_fields, [])),
        JSON.stringify(body.outputFields ?? json<string[]>(row.output_fields, [])),
        status,
        body.selectedForScaffolding === undefined
          ? row.selected_for_scaffolding
          : body.selectedForScaffolding
            ? 1
            : 0,
        id,
      ],
    );
    const updated = await loadUseCase(id);
    const change = classifyUseCaseChange(stateOf(row), stateOf(updated));
    // статус модели сбрасывается только при смене содержания: правка названия или кода его не трогает
    if (change.content) await syncProjectModelStatus(row.project_id);
    await markStale(row.project_id, staleMarksForChange(change, stateOf(row), stateOf(updated)));
    res.json(mapUseCase(updated));
  }),
);

useCasesRouter.delete(
  '/use-cases/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const row = await loadUseCase(id);
    await assertProjectAccess(req, row.project_id);
    await run('DELETE FROM use_cases WHERE id = ?', [id]);
    // убираем ссылку на прецедент из окон
    const windows = await query<{ id: number; use_case_ids: unknown }>(
      'SELECT id, use_case_ids FROM ui_windows WHERE project_id = ?',
      [row.project_id],
    );
    for (const w of windows) {
      const ids = json<number[]>(w.use_case_ids, []);
      if (ids.includes(id)) {
        await run('UPDATE ui_windows SET use_case_ids = ? WHERE id = ?', [
          JSON.stringify(ids.filter((x) => x !== id)),
          w.id,
        ]);
      }
    }
    await syncProjectModelStatus(row.project_id);
    await markStale(row.project_id, staleMarksForMembership('removed', row.code));
    res.json({ ok: true });
  }),
);

/** Диаграмма прецедентов по таблице (п. 1.4). */
useCasesRouter.get(
  '/projects/:projectId/use-cases/diagram',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    const project = await assertProjectAccess(req, projectId);
    const rows = await query<Row>('SELECT * FROM use_cases WHERE project_id = ? ORDER BY code', [projectId]);
    const puml = buildUseCaseDiagram(
      project.name,
      rows.map((r) => ({
        code: r.code,
        title: r.title,
        actor: r.actor,
        preconditions: r.preconditions,
        mainScenario: r.main_scenario,
        postcondition: r.postcondition,
        altScenarios: json<AltScenario[]>(r.alt_scenarios, []),
      })),
    );
    res.json({ puml, source: 'MODEL' });
  }),
);

/** Перестраивает сохранённую диаграмму из таблицы прецедентов: её берёт экспорт ТЗ. */
useCasesRouter.post(
  '/projects/:projectId/use-cases/diagram/rebuild',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    const project = await assertProjectAccess(req, projectId);
    const rows = await query<Row>('SELECT * FROM use_cases WHERE project_id = ? ORDER BY code', [projectId]);
    const puml = buildUseCaseDiagram(
      project.name,
      rows.map((r) => ({
        code: r.code,
        title: r.title,
        actor: r.actor,
        preconditions: r.preconditions,
        mainScenario: r.main_scenario,
        postcondition: r.postcondition,
        altScenarios: json<AltScenario[]>(r.alt_scenarios, []),
      })),
    );
    await run('UPDATE projects SET usecase_puml = ? WHERE id = ?', [puml, projectId]);
    await clearStale(projectId, 'EXPORT_DIAGRAM');
    res.json({ puml });
  }),
);

/** Импорт диаграммы из файла PlantUML: добавляет прецеденты и акторов в таблицу. */
useCasesRouter.post(
  '/projects/:projectId/use-cases/import-diagram',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const body = parseBody(z.object({ puml: z.string().min(1, 'Файл диаграммы пуст') }), req.body);

    const parsed = parseUseCaseDiagram(body.puml);
    if (parsed.useCases.length === 0) {
      throw ApiError.badRequest('Не удалось прочитать диаграмму: проверьте файл');
    }

    const existing = await query<{ code: string; title: string }>(
      'SELECT code, title FROM use_cases WHERE project_id = ?',
      [projectId],
    );
    const codes = existing.map((e) => e.code);
    const titles = new Set(existing.map((e) => e.title.toLowerCase()));

    let added = 0;
    for (const uc of parsed.useCases) {
      if (titles.has(uc.title.toLowerCase())) continue;
      const code = nextUseCaseCode(codes);
      codes.push(code);
      await insert(
        `INSERT INTO use_cases (project_id, code, title, actor, preconditions, main_scenario, postcondition,
                                alt_scenarios, input_fields, output_fields, status)
         VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, 'DRAFT')`,
        [projectId, code, uc.title, uc.actor, JSON.stringify([]), JSON.stringify([]), JSON.stringify([])],
      );
      added += 1;
    }

    await run('UPDATE projects SET usecase_puml = ? WHERE id = ?', [body.puml, projectId]);
    await clearStale(projectId, 'EXPORT_DIAGRAM');
    if (added > 0) {
      await markStale(
        projectId,
        staleMarksForMembership('added', `из диаграммы (${added})`).filter((m) => m.artifact !== 'EXPORT_DIAGRAM'),
      );
    }
    await syncProjectModelStatus(projectId);

    const rows = await query<Row>('SELECT * FROM use_cases WHERE project_id = ? ORDER BY code', [projectId]);
    res.json({
      added,
      skipped: parsed.useCases.length - added,
      actors: parsed.actors,
      includes: parsed.includes,
      items: rows.map(mapUseCase),
    });
  }),
);

async function syncProjectModelStatus(projectId: number) {
  const counts = await queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM use_cases WHERE project_id = ?', [
    projectId,
  ]);
  const total = Number(counts?.total ?? 0);
  await run(
    `UPDATE projects SET model_status = CASE
        WHEN ? = 0 THEN 'NOT_STARTED'
        WHEN model_status = 'READY' THEN 'DRAFT'
        ELSE model_status END
      WHERE id = ?`,
    [total, projectId],
  );
}
