import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { assertProjectAccess, authenticate } from '../auth.js';
import { storagePaths } from '../config.js';
import { insert, json, query, queryOne, run } from '../db.js';
import { ApiError, asyncHandler, idParam, parseBody } from '../http.js';
import { analyzeCode, buildClassDiagram } from '../services/codeAnalysis.js';
import { analyzeRepo } from '../services/astAnalysis.js';
import { cleanupRepo, cloneRepo, readRepoFiles } from '../services/repo.js';
import { checkModel, loadModel } from '../services/modelCheck.js';
import { clearStale } from '../services/staleness.js';
import {
  collectModelElements,
  complianceIndex,
  evaluatePairs,
  findUndocumentedEndpoints,
  suggestPairs,
} from '../services/verification.js';
import { callLlm, LlmUnavailableError } from '../services/llm.js';
import { generateVerifiedPatch } from '../services/patchGuard.js';
import { semanticCheck } from '../services/aiSemantic.js';
import { refineWithAi, type AiLinkStats, type AiSuggestion } from '../services/aiLinking.js';
import { getModelKey } from '../services/vault.js';
import type { ElementKind, ElementStatus, LinkStatus } from '../types.js';

export const verificationRouter = Router();
verificationRouter.use(authenticate);

interface JobRow {
  id: number;
  project_id: number;
  git_repo_url: string;
  git_branch: string;
  check_use_cases: number;
  check_windows_routes: number;
  check_dto_validation: number;
  check_hidden_endpoints: number;
  check_edge_exceptions: number;
  checked_files_count: number;
  compliance_index: string | null;
  total_elements_count: number;
  matched_elements_count: number;
  discrepant_elements_count: number;
  missing_elements_count: number;
  classes_puml: string | null;
  undocumented_json?: string | null;
  semantic_json?: string | null;
  status: string;
  report_file_path: string | null;
  verified_at: Date;
}

function mapJob(r: JobRow) {
  return {
    id: Number(r.id),
    projectId: Number(r.project_id),
    gitRepoUrl: r.git_repo_url,
    gitBranch: r.git_branch,
    checks: {
      useCases: Boolean(r.check_use_cases),
      windowsRoutes: Boolean(r.check_windows_routes),
      dtoValidation: Boolean(r.check_dto_validation),
      hiddenEndpoints: Boolean(r.check_hidden_endpoints),
      edgeExceptions: Boolean(r.check_edge_exceptions),
    },
    checkedFilesCount: Number(r.checked_files_count),
    complianceIndex: r.compliance_index === null ? null : Number(r.compliance_index),
    totals: {
      total: Number(r.total_elements_count),
      matched: Number(r.matched_elements_count),
      discrepant: Number(r.discrepant_elements_count),
      missing: Number(r.missing_elements_count),
    },
    classesPuml: r.classes_puml,
    status: r.status,
    reportFilePath: r.report_file_path,
    verifiedAt: r.verified_at,
  };
}

const jobSchema = z.object({
  gitRepoUrl: z.string().trim().min(5, 'Укажите адрес Git-репозитория').max(500),
  gitBranch: z.string().trim().min(1).max(100).default('main'),
  checkUseCases: z.boolean().default(true),
  checkWindowsRoutes: z.boolean().default(true),
  checkDtoValidation: z.boolean().default(true),
  checkHiddenEndpoints: z.boolean().default(true),
  checkEdgeExceptions: z.boolean().default(true),
});

/**
 * Запуск верификации (п. 1.10): выделение в коде эндпоинтов, классов, схем,
 * компонентов и маршрутов + предложение пар для окна «Сопоставление с кодом».
 */
verificationRouter.post(
  '/projects/:projectId/verification/jobs',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const body = parseBody(jobSchema, req.body);

    const model = await loadModel(projectId);
    if (model.useCases.length === 0) {
      throw ApiError.badRequest('Модель ТЗ не содержит прецедентов: верификация невозможна');
    }

    const jobId = await insert(
      `INSERT INTO verification_jobs (project_id, git_repo_url, git_branch, check_use_cases, check_windows_routes,
                                     check_dto_validation, check_hidden_endpoints, check_edge_exceptions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RUNNING')`,
      [
        projectId,
        body.gitRepoUrl,
        body.gitBranch,
        body.checkUseCases ? 1 : 0,
        body.checkWindowsRoutes ? 1 : 0,
        body.checkDtoValidation ? 1 : 0,
        body.checkHiddenEndpoints ? 1 : 0,
        body.checkEdgeExceptions ? 1 : 0,
      ],
    );

    const workKey = `verif-${jobId}-${Date.now()}`;
    let root: string | null = null;
    try {
      root = await cloneRepo(body.gitRepoUrl, body.gitBranch, workKey);
      const files = readRepoFiles(root);
      if (files.length === 0) {
        throw new ApiError(422, 'В репозитории не найден исходный код поддерживаемых технологий', 'NO_CODE');
      }

      const code = analyzeRepo(files, analyzeCode);
      const elements = collectModelElements(model).filter((el) => {
        if (el.kind === 'USE_CASE') return body.checkUseCases;
        if (el.kind === 'WINDOW' || el.kind === 'TRANSITION') return body.checkWindowsRoutes;
        if (el.kind === 'ENTITY') return body.checkDtoValidation;
        return true;
      });

      const heuristics = suggestPairs(elements, code);

      // ИИ-линковка: выбирает из каталога символов кода; без настроенной модели остаются эвристики
      const llmRow = await queryOne<{ llm_model_id: number | null }>('SELECT llm_model_id FROM projects WHERE id = ?', [projectId]);
      let suggestions: AiSuggestion[] = heuristics.map((h) => ({ ...h, source: 'heuristic' as const, aiConfidence: null, aiReason: null }));
      let ai: AiLinkStats | null = null;
      if (llmRow?.llm_model_id && getModelKey(Number(llmRow.llm_model_id))) {
        const refined = await refineWithAi(Number(llmRow.llm_model_id), elements, heuristics, code);
        suggestions = refined.suggestions;
        ai = refined.stats;
      }

      // сохраняем/обновляем предложенные пары (подтверждённые ранее сохраняются)
      for (const s of suggestions) {
        const existing = await queryOne<{ id: number; status: string }>(
          'SELECT id, status FROM code_links WHERE project_id = ? AND element_kind = ? AND element_id = ?',
          [projectId, s.elementKind, s.elementId],
        );
        if (existing && existing.status === 'CONFIRMED') continue;
        const src = s.source === 'both' ? 'BOTH' : s.source === 'ai' ? 'AI' : 'HEURISTIC';
        if (existing) {
          await run('UPDATE code_links SET code_ref = ?, status = ?, source = ?, ai_confidence = ?, ai_reason = ? WHERE id = ?', [
            s.codeRef,
            s.codeRef ? 'SUGGESTED' : 'NOT_FOUND',
            src,
            s.aiConfidence,
            s.aiReason,
            existing.id,
          ]);
        } else {
          await insert(
            'INSERT INTO code_links (project_id, element_kind, element_id, code_ref, status, source, ai_confidence, ai_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [projectId, s.elementKind, s.elementId, s.codeRef, s.codeRef ? 'SUGGESTED' : 'NOT_FOUND', src, s.aiConfidence, s.aiReason],
          );
        }
      }

      await run(
        'UPDATE verification_jobs SET checked_files_count = ?, total_elements_count = ?, status = ? WHERE id = ?',
        [code.files, elements.length, 'PENDING', jobId],
      );

      res.status(201).json({
        jobId,
        job: mapJob((await queryOne<JobRow>('SELECT * FROM verification_jobs WHERE id = ?', [jobId]))!),
        detected: {
          files: code.files,
          languages: code.languages,
          endpoints: code.endpoints.length,
          classes: code.classes.length,
          routes: code.routes.length,
          models: code.models.length,
        },
        suggestions,
        ai,
      });
    } catch (e) {
      const message = e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Ошибка верификации';
      await run('UPDATE verification_jobs SET status = ? WHERE id = ?', ['FAILED', jobId]);
      throw new ApiError(422, message, 'VERIFICATION_FAILED');
    } finally {
      if (root) cleanupRepo(root);
    }
  }),
);

verificationRouter.get(
  '/projects/:projectId/verification/jobs',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const rows = await query<JobRow>(
      'SELECT * FROM verification_jobs WHERE project_id = ? ORDER BY verified_at DESC',
      [projectId],
    );
    res.json({ items: rows.map(mapJob) });
  }),
);

verificationRouter.get(
  '/verification/jobs/:jobId',
  asyncHandler(async (req, res) => {
    const jobId = idParam(req, 'jobId');
    const job = await queryOne<JobRow>('SELECT * FROM verification_jobs WHERE id = ?', [jobId]);
    if (!job) throw ApiError.notFound('Задача верификации не найдена');
    await assertProjectAccess(req, job.project_id);
    res.json(mapJob(job));
  }),
);

/** Окно «Сопоставление с кодом» (п. 1.11): пары, предложенные системой. */
verificationRouter.get(
  '/projects/:projectId/code-links',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const model = await loadModel(projectId);
    const elements = collectModelElements(model);
    const links = await query<{ element_kind: ElementKind; element_id: number; code_ref: string | null; status: LinkStatus; source: string; ai_confidence: string | null; ai_reason: string | null }>(
      'SELECT element_kind, element_id, code_ref, status, source, ai_confidence, ai_reason FROM code_links WHERE project_id = ?',
      [projectId],
    );
    const byKey = new Map(links.map((l) => [`${l.element_kind}:${l.element_id}`, l]));

    res.json({
      items: elements.map((el) => {
        const link = byKey.get(`${el.kind}:${el.id}`);
        return {
          elementKind: el.kind,
          elementId: el.id,
          elementTitle: el.title,
          requirement: el.requirement,
          codeRef: link?.code_ref ?? null,
          status: link?.status ?? 'NOT_FOUND',
          confirmed: link?.status === 'CONFIRMED',
          source: link?.source ?? 'HEURISTIC',
          aiConfidence: link?.ai_confidence == null ? null : Number(link.ai_confidence),
          aiReason: link?.ai_reason ?? null,
        };
      }),
    });
  }),
);

/** Подтверждение пар: «Подтвердить предложенные» и выбор другого элемента кода. */
verificationRouter.post(
  '/projects/:projectId/code-links',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const body = parseBody(
      z.object({
        links: z
          .array(
            z.object({
              elementKind: z.enum(['USE_CASE', 'WINDOW', 'TRANSITION', 'ENTITY']),
              elementId: z.number().int().positive(),
              codeRef: z.string().trim().max(500).nullable(),
            }),
          )
          .min(1, 'Подтвердите хотя бы одну пару'),
      }),
      req.body,
    );

    for (const l of body.links) {
      const existing = await queryOne<{ id: number }>(
        'SELECT id FROM code_links WHERE project_id = ? AND element_kind = ? AND element_id = ?',
        [projectId, l.elementKind, l.elementId],
      );
      const status: LinkStatus = l.codeRef ? 'CONFIRMED' : 'NOT_FOUND';
      if (existing) {
        await run('UPDATE code_links SET code_ref = ?, status = ? WHERE id = ?', [l.codeRef, status, existing.id]);
      } else {
        await insert('INSERT INTO code_links (project_id, element_kind, element_id, code_ref, status) VALUES (?, ?, ?, ?, ?)', [
          projectId,
          l.elementKind,
          l.elementId,
          l.codeRef,
          status,
        ]);
      }
    }

    res.json({ ok: true, confirmed: body.links.length });
  }),
);

/**
 * Построение отчёта (п. 1.12): перепроверка кода по подтверждённым парам,
 * матрица трассируемости, диаграмма классов в PlantUML, индекс соответствия.
 */
verificationRouter.post(
  '/projects/:projectId/verification/report',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const body = parseBody(z.object({ jobId: z.number().int().positive().optional() }), req.body ?? {});

    const job =
      (body.jobId
        ? await queryOne<JobRow>('SELECT * FROM verification_jobs WHERE id = ? AND project_id = ?', [body.jobId, projectId])
        : await queryOne<JobRow>('SELECT * FROM verification_jobs WHERE project_id = ? ORDER BY verified_at DESC LIMIT 1', [
            projectId,
          ])) ?? null;
    if (!job) throw ApiError.badRequest('Сначала запустите процесс верификации');

    const links = await query<{ element_kind: ElementKind; element_id: number; code_ref: string | null; status: LinkStatus }>(
      'SELECT element_kind, element_id, code_ref, status FROM code_links WHERE project_id = ?',
      [projectId],
    );
    const confirmed = links.filter((l) => l.status === 'CONFIRMED');
    if (confirmed.length === 0) throw new ApiError(400, 'Подтвердите хотя бы одну пару', 'NO_CONFIRMED_PAIRS');

    const workKey = `report-${job.id}-${Date.now()}`;
    let root: string | null = null;
    try {
      root = await cloneRepo(job.git_repo_url, job.git_branch, workKey);
      const files = readRepoFiles(root);
      const code = analyzeRepo(files, analyzeCode);
      const model = await loadModel(projectId);
      const elements = collectModelElements(model);
      let evaluated = evaluatePairs(elements, confirmed, code);
      // смысловая проверка прецедентов ИИ (с контролем цитат); без модели остаются эвристики
      const llmRow = await queryOne<{ llm_model_id: number | null }>('SELECT llm_model_id FROM projects WHERE id = ?', [projectId]);
      let semantic = null as Awaited<ReturnType<typeof semanticCheck>>['stats'] | null;
      if (llmRow?.llm_model_id && getModelKey(Number(llmRow.llm_model_id))) {
        const sem = await semanticCheck(Number(llmRow.llm_model_id), elements, evaluated, code);
        evaluated = sem.evaluated;
        semantic = sem.stats;
      }
      const rate = complianceIndex(evaluated);

      // диаграмма классов кода
      const classStatus = new Map<string, ElementStatus>();
      for (const e of evaluated) {
        if (!e.codeRef) continue;
        const name = e.codeRef.split(':').pop()?.trim();
        if (name) classStatus.set(name, e.status);
      }
      const puml = buildClassDiagram(code.classes, classStatus as Map<string, 'MATCHED' | 'DISCREPANCY' | 'NOT_IMPLEMENTED'>);

      await run('DELETE FROM verification_discrepancies WHERE verification_job_id = ?', [job.id]);
      for (const e of evaluated) {
        await insert(
          `INSERT INTO verification_discrepancies (verification_job_id, element_kind, element_id, element_title,
                                                   status, compliance_percentage, code_reference,
                                                   model_requirement, discrepancy_details, patch_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NONE')`,
          [
            job.id,
            e.elementKind,
            e.elementId,
            e.elementTitle,
            e.status,
            e.compliancePercentage,
            e.codeRef,
            e.requirement,
            e.discrepancyDetails,
          ],
        );
      }

      const matched = evaluated.filter((e) => e.status === 'MATCHED').length;
      const discrepant = evaluated.filter((e) => e.status === 'DISCREPANCY').length;
      const missing = evaluated.filter((e) => e.status === 'NOT_IMPLEMENTED').length;

      // эндпоинты, которых нет ни в одном подтверждённом прецеденте (проверка включается флагом задачи)
      const undocumented = job.check_hidden_endpoints ? findUndocumentedEndpoints(code, confirmed) : [];

      await run(
        `UPDATE verification_jobs SET compliance_index = ?, total_elements_count = ?, matched_elements_count = ?,
                discrepant_elements_count = ?, missing_elements_count = ?, classes_puml = ?,
                undocumented_json = ?, semantic_json = ?, status = 'COMPLETED',
                verified_at = NOW() WHERE id = ?`,
        [
          rate,
          evaluated.length,
          matched,
          discrepant,
          missing,
          puml,
          JSON.stringify(undocumented),
          semantic ? JSON.stringify(semantic) : null,
          job.id,
        ],
      );
      await run('UPDATE projects SET verification_rate = ? WHERE id = ?', [rate, projectId]);
      await clearStale(projectId, 'VERIFICATION');

      const check = checkModel(model);
      void check;

      res.json({
        job: mapJob((await queryOne<JobRow>('SELECT * FROM verification_jobs WHERE id = ?', [job.id]))!),
        items: await loadDiscrepancies(job.id),
        semantic,
        parsers: { python: code.ast?.python ?? false, typescript: code.ast?.typescript ?? false, errors: code.ast?.errors ?? [] },
        undocumentedEndpoints: undocumented,
      });
    } catch (e) {
      await run('UPDATE verification_jobs SET status = ? WHERE id = ?', ['FAILED', job.id]);
      const message = e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Ошибка построения отчёта';
      throw new ApiError(422, message, 'REPORT_FAILED');
    } finally {
      if (root) cleanupRepo(root);
    }
  }),
);

async function loadDiscrepancies(jobId: number) {
  const rows = await query(
    `SELECT * FROM verification_discrepancies WHERE verification_job_id = ? ORDER BY FIELD(status, 'DISCREPANCY', 'NOT_IMPLEMENTED', 'MATCHED'), id`,
    [jobId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    elementKind: r.element_kind,
    elementId: r.element_id === null ? null : Number(r.element_id),
    elementTitle: r.element_title,
    status: r.status,
    compliancePercentage: Number(r.compliance_percentage),
    codeReference: r.code_reference,
    modelRequirement: r.model_requirement,
    discrepancyDetails: r.discrepancy_details,
    patchCode: r.patch_code,
    patchStatus: r.patch_status,
  }));
}

/** Данные отчёта верификации (п. 1.12). */
verificationRouter.get(
  '/projects/:projectId/verification/report',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const job = await queryOne<JobRow>(
      'SELECT * FROM verification_jobs WHERE project_id = ? ORDER BY verified_at DESC LIMIT 1',
      [projectId],
    );
    if (!job) {
      res.json({ job: null, items: [] });
      return;
    }
    res.json({
      job: mapJob(job),
      items: await loadDiscrepancies(job.id),
      // сохранённые результаты ИИ-проверок: без них блоки пропадают после перезагрузки страницы
      semantic: json<unknown>(job.semantic_json ?? null, null),
      undocumentedEndpoints: json<unknown[]>(job.undocumented_json ?? null, []),
    });
  }),
);

/** Генерация патча кода по расхождению (п. 1.12). */
verificationRouter.post(
  '/discrepancies/:id/patch',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const row = await queryOne<{
      id: number;
      verification_job_id: number;
      element_title: string;
      status: string;
      code_reference: string | null;
      model_requirement: string | null;
      discrepancy_details: string | null;
    }>('SELECT * FROM verification_discrepancies WHERE id = ?', [id]);
    if (!row) throw ApiError.notFound('Строка отчёта не найдена');
    const job = await queryOne<JobRow>('SELECT * FROM verification_jobs WHERE id = ?', [row.verification_job_id]);
    if (!job) throw ApiError.notFound('Задача верификации не найдена');
    const project = await assertProjectAccess(req, job.project_id);
    void project;

    if (row.status === 'MATCHED') {
      throw new ApiError(400, 'Расхождений не выявлено. Код полностью соответствует ТЗ', 'NO_DISCREPANCY');
    }

    const projectRow = await queryOne<{ llm_model_id: number | null }>('SELECT llm_model_id FROM projects WHERE id = ?', [
      job.project_id,
    ]);

    let patch: string | null = null;
    // LLM используется, когда модель настроена и для неё сохранён ключ (п. 1.12)
    const llmConfigured = Boolean(projectRow?.llm_model_id) && Boolean(getModelKey(Number(projectRow?.llm_model_id)));
    if (projectRow?.llm_model_id && llmConfigured && row.code_reference) {
      try {
        // патч строит git по новой версии файла; без проверки синтаксиса и применимости он не выдаётся
        const result = await generateVerifiedPatch({
          modelId: projectRow.llm_model_id,
          repoUrl: job.git_repo_url,
          branch: job.git_branch,
          codeRef: row.code_reference,
          title: row.element_title,
          requirement: row.model_requirement ?? '',
          details: row.discrepancy_details ?? '',
        });
        if (!result.patch) {
          await run('UPDATE verification_discrepancies SET patch_status = ? WHERE id = ?', ['REJECTED', id]);
          throw new ApiError(422, `Не удалось составить корректный патч: ${result.error ?? 'ошибка проверки'}`, 'PATCH_REJECTED');
        }
        patch = result.patch;
      } catch (e) {
        if (e instanceof LlmUnavailableError) throw new ApiError(503, e.message, 'LLM_UNAVAILABLE');
        if (e instanceof ApiError) throw e;
      }
    }

    if (!patch) {
      // Офлайн-патч: понятная заготовка с требованием ТЗ
      patch =
        `--- a/${row.code_reference?.split(':')[0] ?? 'app/unknown.py'}\n` +
        `+++ b/${row.code_reference?.split(':')[0] ?? 'app/unknown.py'}\n` +
        `@@ -1,1 +1,3 @@\n` +
        `+// Требование ТЗ: ${(row.model_requirement ?? '').split('\n')[0]}\n` +
        `+// TODO: устранить расхождение — ${(row.discrepancy_details ?? '').split('\n')[0]}\n`;
    }

    const dir = path.join(storagePaths.patches, String(job.project_id));
    fs.mkdirSync(dir, { recursive: true });
    const patchPath = path.join(dir, `discrepancy_${row.id}.diff`);
    fs.writeFileSync(patchPath, patch, 'utf8');

    await run('UPDATE verification_discrepancies SET patch_code = ?, patch_status = ? WHERE id = ?', [
      patch,
      'GENERATED',
      id,
    ]);

    res.status(201).json({
      patch,
      filePath: patchPath,
      downloadUrl: `/api/discrepancies/${id}/patch.diff`,
    });
  }),
);

verificationRouter.get(
  '/discrepancies/:id/patch.diff',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const row = await queryOne<{ patch_code: string | null; verification_job_id: number }>(
      'SELECT patch_code, verification_job_id FROM verification_discrepancies WHERE id = ?',
      [id],
    );
    if (!row?.patch_code) throw ApiError.notFound('Патч не сформирован');
    const job = await queryOne<JobRow>('SELECT project_id FROM verification_jobs WHERE id = ?', [row.verification_job_id]);
    await assertProjectAccess(req, job!.project_id);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="discrepancy_${id}.diff"`);
    res.send(row.patch_code);
  }),
);

/** Экспорт отчёта верификации в Word (п. 1.12). */
verificationRouter.get(
  '/projects/:projectId/verification/report.docx',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    const project = await assertProjectAccess(req, projectId);
    const job = await queryOne<JobRow>(
      'SELECT * FROM verification_jobs WHERE project_id = ? ORDER BY verified_at DESC LIMIT 1',
      [projectId],
    );
    if (!job) throw ApiError.badRequest('Отчёт ещё не построен');
    const items = await loadDiscrepancies(job.id);

    const { buildVerificationDocx } = await import('../services/reportDocx.js');
    const buf = await buildVerificationDocx(project.name, mapJob(job), items);

    const dir = path.join(storagePaths.reports, String(projectId));
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `verification_report_${job.id}.docx`);
    fs.writeFileSync(target, buf);
    await run('UPDATE verification_jobs SET report_file_path = ? WHERE id = ?', [target, job.id]);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="verification_report.docx"`);
    res.send(buf);
  }),
);

/** Пересчёт отчёта по уже подтверждённым парам без нового клонирования (для UI). */
verificationRouter.get(
  '/projects/:projectId/verification/last-summary',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const row = await queryOne(
      `SELECT v.id, v.compliance_index, v.verified_at, v.total_elements_count, v.matched_elements_count,
              v.discrepant_elements_count, v.missing_elements_count, v.classes_puml, v.git_repo_url, v.git_branch
         FROM verification_jobs v WHERE v.project_id = ? ORDER BY v.verified_at DESC LIMIT 1`,
      [projectId],
    );
    res.json({ job: row ? mapJob(row as JobRow) : null });
  }),
);

/** Автодополнение элементов кода для выбора в паре (п. 1.11). */
verificationRouter.get(
  '/projects/:projectId/verification/code-options',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const job = await queryOne<JobRow>(
      'SELECT * FROM verification_jobs WHERE project_id = ? ORDER BY verified_at DESC LIMIT 1',
      [projectId],
    );
    if (!job) {
      res.json({ items: [] });
      return;
    }
    const workKey = `options-${job.id}-${Date.now()}`;
    let root: string | null = null;
    try {
      root = await cloneRepo(job.git_repo_url, job.git_branch, workKey);
      const code = analyzeCode(readRepoFiles(root));
      const items = [
        ...code.classes.map((c) => `${c.repoFile}: ${c.name}`),
        ...code.classes.flatMap((c) => c.methods.map((m) => `${c.repoFile}: ${m.name}()`)),
        ...code.endpoints.map((e) => `${e.repoFile}: ${e.method} ${e.path}`),
        ...code.routes.map((r) => `${r.repoFile}: маршрут ${r.route}`),
        ...code.models.map((m) => `${m.repoFile}: ${m.name}`),
      ];
      res.json({ items: [...new Set(items)] });
    } catch {
      res.json({ items: [] });
    } finally {
      if (root) cleanupRepo(root);
    }
  }),
);
