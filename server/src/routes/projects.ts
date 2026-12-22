import { Router } from 'express';
import { z } from 'zod';
import { assertProjectAccess, authenticate } from '../auth.js';
import { insert, json, query, queryOne, run } from '../db.js';
import { ApiError, asyncHandler, idParam, parseBody } from '../http.js';
import { checkModel, loadModel } from '../services/modelCheck.js';
import { getStale } from '../services/staleness.js';
import type { ModelCheckResult } from '../types.js';

export const projectsRouter = Router();
projectsRouter.use(authenticate);

const projectSchema = z.object({
  name: z.string().trim().min(1, 'Введите наименование проекта').max(255),
  description: z.string().trim().max(2000).optional().nullable(),
  archPattern: z.enum(['CLEAN_ARCHITECTURE', 'HEXAGONAL', 'LAYERED']).default('CLEAN_ARCHITECTURE'),
  backendStack: z.string().trim().min(1, 'Выберите стек бэкенда').max(255),
  frontendStack: z.string().trim().min(1, 'Выберите стек фронтенда').max(255),
  llmModelId: z.number().int().positive().nullable().optional(),
});

/** Главная панель управления (п. 1.2): карточки проектов пользователя. */
projectsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = String(req.query.search ?? '').trim();
    const isAdmin = req.user!.role === 'ADMIN';
    const params: unknown[] = [];
    let where = '1 = 1';
    if (!isAdmin) {
      where += ' AND p.user_id = ?';
      params.push(req.user!.id);
    }
    if (search) {
      where += ' AND p.name LIKE ?';
      params.push(`%${search}%`);
    }

    const rows = await query(
      `SELECT p.id, p.name, p.description, p.arch_pattern, p.backend_stack, p.frontend_stack,
              p.model_status, p.scaffolding_status, p.verification_rate, p.reverse_engineering_status,
              p.created_at, p.updated_at, p.user_id,
              m.model_name AS llm_model_name, m.provider_name AS llm_provider_name,
              u.full_name AS owner_name,
              (SELECT COUNT(*) FROM use_cases c WHERE c.project_id = p.id) AS use_cases_count,
              (SELECT COUNT(*) FROM ui_windows w WHERE w.project_id = p.id) AS windows_count,
              (SELECT COUNT(*) FROM data_entities e WHERE e.project_id = p.id) AS entities_count,
              (SELECT COUNT(*) FROM project_files f WHERE f.project_id = p.id) AS files_count
         FROM projects p
         LEFT JOIN llm_models m ON m.id = p.llm_model_id
         LEFT JOIN users u ON u.id = p.user_id
        WHERE ${where}
        ORDER BY p.updated_at DESC`,
      params,
    );

    res.json({
      items: rows.map((r) => ({
        id: Number(r.id),
        name: r.name,
        description: r.description,
        archPattern: r.arch_pattern,
        backendStack: r.backend_stack,
        frontendStack: r.frontend_stack,
        modelStatus: r.model_status,
        scaffoldingStatus: r.scaffolding_status,
        verificationRate: r.verification_rate === null ? null : Number(r.verification_rate),
        reverseEngineeringStatus: r.reverse_engineering_status,
        llmModelName: r.llm_model_name,
        llmProviderName: r.llm_provider_name,
        ownerName: r.owner_name,
        useCasesCount: Number(r.use_cases_count),
        windowsCount: Number(r.windows_count),
        entitiesCount: Number(r.entities_count),
        filesCount: Number(r.files_count),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
      search,
    });
  }),
);

/** Справочники для окна создания проекта (п. 1.3). */
projectsRouter.get(
  '/options',
  asyncHandler(async (_req, res) => {
    const models = await query(
      'SELECT id, provider_name, model_name, status FROM llm_models ORDER BY provider_name, model_name',
    );
    res.json({
      archPatterns: [
        { value: 'CLEAN_ARCHITECTURE', label: 'Clean Architecture' },
        { value: 'HEXAGONAL', label: 'Гексагональная архитектура' },
        { value: 'LAYERED', label: 'Слоистая архитектура' },
      ],
      backendStacks: [
        'Python / FastAPI',
        'Python / Django',
        'Node.js / Express (TypeScript)',
        'NestJS (TypeScript)',
        'Go / Gin',
        'Java / Spring Boot',
        'C# / ASP.NET Core',
      ],
      frontendStacks: ['React / TypeScript', 'Vue 3 / TypeScript', 'Angular', 'Svelte', 'Без фронтенда'],
      llmModels: models.map((m) => ({
        id: Number(m.id),
        providerName: m.provider_name,
        modelName: m.model_name,
        status: m.status,
      })),
    });
  }),
);

projectsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = parseBody(projectSchema, req.body);
    const id = await insert(
      `INSERT INTO projects (user_id, name, description, arch_pattern, backend_stack, frontend_stack, llm_model_id, model_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'NOT_STARTED')`,
      [
        req.user!.id,
        body.name,
        body.description ?? null,
        body.archPattern,
        body.backendStack,
        body.frontendStack,
        body.llmModelId ?? null,
      ],
    );
    const project = await getProject(req, id);
    res.status(201).json(project);
  }),
);

async function getProject(req: import('express').Request, id: number) {
  await assertProjectAccess(req, id);
  const row = await queryOne(
    `SELECT p.*, m.model_name AS llm_model_name, m.provider_name AS llm_provider_name, u.full_name AS owner_name
       FROM projects p
       LEFT JOIN llm_models m ON m.id = p.llm_model_id
       LEFT JOIN users u ON u.id = p.user_id
      WHERE p.id = ?`,
    [id],
  );
  if (!row) throw ApiError.notFound('Проект не найден');
  const counts = await queryOne<{
    use_cases_count: number;
    windows_count: number;
    entities_count: number;
    transitions_count: number;
  }>(
    `SELECT (SELECT COUNT(*) FROM use_cases WHERE project_id = ?) AS use_cases_count,
            (SELECT COUNT(*) FROM ui_windows WHERE project_id = ?) AS windows_count,
            (SELECT COUNT(*) FROM data_entities WHERE project_id = ?) AS entities_count,
            (SELECT COUNT(*) FROM window_transitions t JOIN ui_windows w ON w.id = t.from_window_id WHERE w.project_id = ?) AS transitions_count`,
    [id, id, id, id],
  );
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description,
    archPattern: row.arch_pattern,
    backendStack: row.backend_stack,
    frontendStack: row.frontend_stack,
    llmModelId: row.llm_model_id === null ? null : Number(row.llm_model_id),
    llmModelName: row.llm_model_name,
    llmProviderName: row.llm_provider_name,
    ownerName: row.owner_name,
    modelStatus: row.model_status,
    modelCheck: json<ModelCheckResult | null>(row.model_check_json, null),
    modelCheckedAt: row.model_checked_at,
    scaffoldingStatus: row.scaffolding_status,
    verificationRate: row.verification_rate === null ? null : Number(row.verification_rate),
    reverseEngineeringStatus: row.reverse_engineering_status,
    usecasePuml: row.usecase_puml,
    stale: await getStale(id, {
      scaffold: row.scaffolding_status === 'GENERATED',
      verification: row.verification_rate !== null,
      exportDiagram: Boolean(row.usecase_puml),
    }),
    counts: {
      useCases: Number(counts?.use_cases_count ?? 0),
      windows: Number(counts?.windows_count ?? 0),
      entities: Number(counts?.entities_count ?? 0),
      transitions: Number(counts?.transitions_count ?? 0),
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

projectsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await getProject(req, idParam(req)));
  }),
);

projectsRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    await assertProjectAccess(req, id);
    const body = parseBody(projectSchema.partial(), req.body);
    const fields: string[] = [];
    const params: unknown[] = [];
    const map: Record<string, unknown> = {
      name: body.name,
      description: body.description,
      arch_pattern: body.archPattern,
      backend_stack: body.backendStack,
      frontend_stack: body.frontendStack,
      llm_model_id: body.llmModelId,
    };
    for (const [col, value] of Object.entries(map)) {
      if (value !== undefined) {
        fields.push(`${col} = ?`);
        params.push(value);
      }
    }
    if (!fields.length) throw ApiError.badRequest('Нет данных для изменения');
    params.push(id);
    await run(`UPDATE projects SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json(await getProject(req, id));
  }),
);

projectsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    await assertProjectAccess(req, id);
    await run('DELETE FROM projects WHERE id = ?', [id]);
    res.json({ ok: true });
  }),
);

/** Проверка полноты модели ТЗ (п. 1.8). */
projectsRouter.post(
  '/:id/check',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    await assertProjectAccess(req, id);
    const model = await loadModel(id);
    const result = checkModel(model);
    const modelStatus = model.useCases.length === 0 ? 'NOT_STARTED' : result.criticalCount === 0 ? 'READY' : 'DRAFT';
    await run('UPDATE projects SET model_check_json = ?, model_checked_at = NOW(), model_status = ? WHERE id = ?', [
      JSON.stringify(result),
      modelStatus,
      id,
    ]);
    res.json({ check: result, modelStatus });
  }),
);
