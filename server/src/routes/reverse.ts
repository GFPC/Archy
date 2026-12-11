import { Router } from 'express';
import { z } from 'zod';
import { assertProjectAccess, authenticate } from '../auth.js';
import { insert, json, query, queryOne, run } from '../db.js';
import { ApiError, asyncHandler, idParam, parseBody } from '../http.js';
import { analyzeCode } from '../services/codeAnalysis.js';
import { cleanupRepo, cloneRepo, readRepoFiles } from '../services/repo.js';
import { nextUseCaseCode } from '../services/plantuml.js';

export const reverseRouter = Router();
reverseRouter.use(authenticate);

const reverseSchema = z.object({
  gitRepoUrl: z.string().trim().min(5, 'Укажите адрес Git-репозитория').max(500),
  gitBranch: z.string().trim().min(1).max(100).default('main'),
  languages: z.string().trim().max(255).optional(),
  restore: z
    .object({
      useCases: z.boolean().default(true),
      windows: z.boolean().default(true),
      transitions: z.boolean().default(true),
      dataModel: z.boolean().default(true),
      apiSpec: z.boolean().default(false),
    })
    .default({ useCases: true, windows: true, transitions: true, dataModel: true, apiSpec: false }),
  force: z.boolean().default(false),
});

/** Окно «Обратное проектирование» (п. 1.13): разбор репозитория без записи в модель. */
reverseRouter.post(
  '/projects/:projectId/reverse-engineering/analyze',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    const project = await assertProjectAccess(req, projectId);
    const body = parseBody(reverseSchema, req.body);

    const model = {
      useCases: await queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM use_cases WHERE project_id = ?', [projectId]),
      windows: await queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM ui_windows WHERE project_id = ?', [projectId]),
      entities: await queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM data_entities WHERE project_id = ?', [projectId]),
    };
    const existingCount = Number(model.useCases?.n ?? 0) + Number(model.windows?.n ?? 0) + Number(model.entities?.n ?? 0);
    if (existingCount > 0 && !body.force) {
      throw new ApiError(
        409,
        'Найденные элементы будут добавлены к существующим, одинаковые названия не дублируются. Продолжить?',
        'MODEL_NOT_EMPTY',
        { existingCount },
      );
    }

    const workKey = `reverse-${projectId}-${Date.now()}`;
    let root: string | null = null;
    try {
      root = await cloneRepo(body.gitRepoUrl, body.gitBranch, workKey);
      const files = readRepoFiles(root);
      if (files.length === 0) {
        throw new ApiError(422, 'В репозитории не найден исходный код поддерживаемых технологий', 'NO_CODE');
      }
      const code = analyzeCode(files);

      // черновик параметров анализа
      const docId = await insert(
        `INSERT INTO generated_documents (project_id, source, git_repo_url, languages_and_frameworks,
                                          detected_endpoints_count, detected_models_count, detected_business_scenarios_count,
                                          document_title, page_count, sections_json, status)
         VALUES (?, 'REVERSE_ENGINEERING', ?, ?, ?, ?, ?, ?, 0, ?, 'DRAFT')`,
        [
          projectId,
          body.gitRepoUrl,
          body.languages ?? code.languages.join(', '),
          code.endpoints.length,
          code.models.length,
          code.endpoints.length + code.models.length,
          `Анализ репозитория ${body.gitRepoUrl.split('/').pop()?.replace(/\.git$/, '') ?? ''}`,
          JSON.stringify(body.restore),
        ],
      );

      res.json({
        documentId: docId,
        project: project.name,
        detected: {
          files: code.files,
          languages: code.languages,
          endpoints: code.endpoints.length,
          models: code.models.length,
          scenarios: code.endpoints.length,
          routes: code.routes.length,
        },
        preview: {
          endpoints: code.endpoints.slice(0, 10),
          models: code.models.slice(0, 10),
          routes: code.routes.slice(0, 10),
        },
      });
    } finally {
      if (root) cleanupRepo(root);
    }
  }),
);

/** Запуск анализа и запись найденных элементов в модель ТЗ. */
reverseRouter.post(
  '/projects/:projectId/reverse-engineering/apply',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const body = parseBody(reverseSchema, req.body);

    await run('UPDATE projects SET reverse_engineering_status = ? WHERE id = ?', ['IN_PROGRESS', projectId]);

    const workKey = `reverse-apply-${projectId}-${Date.now()}`;
    let root: string | null = null;
    try {
      root = await cloneRepo(body.gitRepoUrl, body.gitBranch, workKey);
      const files = readRepoFiles(root);
      if (files.length === 0) {
        throw new ApiError(422, 'В репозитории не найден исходный код поддерживаемых технологий', 'NO_CODE');
      }
      const code = analyzeCode(files);

      const existingCodes = (await query<{ code: string }>('SELECT code FROM use_cases WHERE project_id = ?', [projectId])).map(
        (r) => r.code,
      );
      const existingTitles = new Set(
        (await query<{ title: string }>('SELECT title FROM use_cases WHERE project_id = ?', [projectId])).map((r) =>
          r.title.toLowerCase(),
        ),
      );
      const existingWindows = new Set(
        (await query<{ name: string }>('SELECT name FROM ui_windows WHERE project_id = ?', [projectId])).map((r) =>
          r.name.toLowerCase(),
        ),
      );
      const existingEntities = new Set(
        (await query<{ name: string }>('SELECT name FROM data_entities WHERE project_id = ?', [projectId])).map((r) =>
          r.name.toLowerCase(),
        ),
      );

      let addedUseCases = 0;
      let addedWindows = 0;
      let addedEntities = 0;
      let addedTransitions = 0;

      // Прецеденты из эндпоинтов
      if (body.restore.useCases) {
        for (const ep of code.endpoints) {
          const title = `Обработка ${ep.method} ${ep.path}`;
          if (existingTitles.has(title.toLowerCase())) continue;
          const code = nextUseCaseCode(existingCodes);
          existingCodes.push(code);
          await insert(
            `INSERT INTO use_cases (project_id, code, title, actor, preconditions, main_scenario, postcondition,
                                    alt_scenarios, input_fields, output_fields, status)
             VALUES (?, ?, ?, 'API-клиент', ?, ?, ?, ?, ?, ?, 'DRAFT')`,
            [
              projectId,
              code,
              title,
              `Эндпоинт существует в коде: ${ep.repoFile}`,
              `Клиент вызывает ${ep.method} ${ep.path}`,
              `Система обрабатывает запрос и возвращает ответ`,
              JSON.stringify([]),
              JSON.stringify([]),
              JSON.stringify([]),
            ],
          );
          addedUseCases += 1;
        }
      }

      // Окна из маршрутов фронтенда
      const windowIdByRoute = new Map<string, number>();
      if (body.restore.windows) {
        for (const r of code.routes) {
          const name = routeToWindowName(r.route);
          if (!name || existingWindows.has(name.toLowerCase())) continue;
          const id = await insert(
            'INSERT INTO ui_windows (project_id, name, image_path, use_case_ids) VALUES (?, ?, NULL, ?)',
            [projectId, name, JSON.stringify([])],
          );
          existingWindows.add(name.toLowerCase());
          windowIdByRoute.set(r.route, id);
          addedWindows += 1;
        }
      }

      // Сущности из моделей данных
      if (body.restore.dataModel) {
        for (const m of code.models) {
          if (existingEntities.has(m.name.toLowerCase())) continue;
          const fields = m.fields.length
            ? m.fields.map((f) => ({ name: f.name, type: f.type ?? 'string', required: !f.nullable, constraints: '' }))
            : [{ name: 'id', type: 'uuid', required: true, constraints: 'уникальное' }];
          await insert('INSERT INTO data_entities (project_id, name, description, fields) VALUES (?, ?, ?, ?)', [
            projectId,
            m.name,
            `Восстановлено из ${m.repoFile}`,
            JSON.stringify(fields),
          ]);
          existingEntities.add(m.name.toLowerCase());
          addedEntities += 1;
        }
      }

      // Переходы: связываем окна последовательностью по файлам маршрутов
      if (body.restore.transitions && windowIdByRoute.size > 1) {
        const created = [...windowIdByRoute.entries()];
        for (let i = 0; i < created.length - 1; i += 1) {
          const [routeFrom, fromId] = created[i]!;
          const [, toId] = created[i + 1]!;
          await insert(
            'INSERT INTO window_transitions (from_window_id, to_window_id, action, transition_condition, use_case_id) VALUES (?, ?, ?, NULL, NULL)',
            [fromId, toId, `Восстановленный переход ${routeFrom}`],
          );
          addedTransitions += 1;
        }
      }

      await insert(
        `INSERT INTO generated_documents (project_id, source, git_repo_url, languages_and_frameworks,
                                          detected_endpoints_count, detected_models_count, detected_business_scenarios_count,
                                          document_title, page_count, sections_json, status)
         VALUES (?, 'REVERSE_ENGINEERING', ?, ?, ?, ?, ?, ?, 0, ?, 'READY_FOR_EXPORT')`,
        [
          projectId,
          body.gitRepoUrl,
          body.languages ?? code.languages.join(', '),
          code.endpoints.length,
          code.models.length,
          code.endpoints.length,
          `Анализ репозитория ${body.gitRepoUrl.split('/').pop()?.replace(/\.git$/, '') ?? ''}`,
          JSON.stringify({ ...body.restore, appliedAt: new Date().toISOString() }),
        ],
      );

      await run('UPDATE projects SET reverse_engineering_status = ? WHERE id = ?', ['COMPLETED', projectId]);

      res.json({
        added: { useCases: addedUseCases, windows: addedWindows, entities: addedEntities, transitions: addedTransitions },
        detected: {
          files: code.files,
          languages: code.languages,
          endpoints: code.endpoints.length,
          models: code.models.length,
          routes: code.routes.length,
        },
      });
    } catch (e) {
      await run('UPDATE projects SET reverse_engineering_status = ? WHERE id = ?', ['FAILED', projectId]);
      throw e;
    } finally {
      if (root) cleanupRepo(root);
    }
  }),
);

function routeToWindowName(route: string): string {
  const clean = route.replace(/^\/|\/$/g, '').replace(/[:*].*$/, '').replace(/[/_-]+/g, ' ').trim();
  if (!clean) return 'Главное окно';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

reverseRouter.get(
  '/projects/:projectId/reverse-engineering/history',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const rows = await query(
      `SELECT id, git_repo_url, languages_and_frameworks, detected_endpoints_count, detected_models_count,
              detected_business_scenarios_count, status, created_at
         FROM generated_documents WHERE project_id = ? AND source = 'REVERSE_ENGINEERING'
        ORDER BY created_at DESC LIMIT 20`,
      [projectId],
    );
    res.json({
      items: rows.map((r) => ({
        id: Number(r.id),
        gitRepoUrl: r.git_repo_url,
        languages: r.languages_and_frameworks,
        endpoints: Number(r.detected_endpoints_count),
        models: Number(r.detected_models_count),
        scenarios: Number(r.detected_business_scenarios_count),
        status: r.status,
        createdAt: r.created_at,
        sections: json<Record<string, unknown>>(r.sections_json, {}),
      })),
    });
  }),
);
