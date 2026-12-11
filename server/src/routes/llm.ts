import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../auth.js';
import { insert, query, queryOne, run } from '../db.js';
import { ApiError, asyncHandler, idParam, parseBody } from '../http.js';
import { maskSecret } from '../crypto.js';
import { callLlm, healthCheck, type LlmModelRow } from '../services/llm.js';
import { deleteModelKey, getModelKey, setModelKey } from '../services/vault.js';
import type { FixType } from '../types.js';

export const llmRouter = Router();
llmRouter.use(authenticate);

function mapModel(r: LlmModelRow & { fixes_applied_count?: number }) {
  return {
    id: Number(r.id),
    providerName: r.provider_name,
    modelName: r.model_name,
    modelCode: r.model_code,
    apiBaseUrl: r.api_base_url,
    apiKeyMasked: r.api_key_masked,
    hasKey: Boolean(getModelKey(Number(r.id))),
    fallbackUrl: r.fallback_url,
    temperature: Number(r.temperature),
    maxContextTokens: Number(r.max_context_tokens),
    promptTemplateVersion: r.prompt_template_version,
    status: r.status,
    isFallback: Boolean(r.is_fallback),
    lastHealthCheckAt: (r as unknown as { last_health_check_at: Date | null }).last_health_check_at,
    fixesAppliedCount: Number(r.fixes_applied_count ?? 0),
  };
}

/** Окно «Настройки LLM-провайдеров и системы» (п. 1.15) — только Администратор. */
llmRouter.get(
  '/models',
  requireRole('ADMIN'),
  asyncHandler(async (_req, res) => {
    const rows = await query<LlmModelRow>(
      'SELECT * FROM llm_models ORDER BY is_fallback ASC, provider_name, model_name',
    );
    res.json({ items: rows.map((r) => mapModel(r)) });
  }),
);

llmRouter.post(
  '/models',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const body = parseBody(
      z.object({
        providerName: z.string().trim().min(1).max(100),
        modelName: z.string().trim().min(1).max(150),
        modelCode: z.string().trim().min(1).max(100),
        apiBaseUrl: z.string().trim().url('Укажите корректный адрес API'),
        fallbackUrl: z.string().trim().url().nullable().optional(),
        temperature: z.number().min(0).max(2).default(0.1),
        maxContextTokens: z.number().int().positive().max(2_000_000).default(128000),
        isFallback: z.boolean().default(false),
      }),
      req.body,
    );
    const dup = await queryOne('SELECT id FROM llm_models WHERE model_code = ?', [body.modelCode]);
    if (dup) throw ApiError.conflict('Модель с таким идентификатором уже добавлена');

    const id = await insert(
      `INSERT INTO llm_models (provider_name, model_name, model_code, api_base_url, fallback_url,
                               temperature, max_context_tokens, is_fallback)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        body.providerName,
        body.modelName,
        body.modelCode,
        body.apiBaseUrl,
        body.fallbackUrl ?? null,
        body.temperature,
        body.maxContextTokens,
        body.isFallback ? 1 : 0,
      ],
    );
    const row = await queryOne<LlmModelRow>('SELECT * FROM llm_models WHERE id = ?', [id]);
    res.status(201).json(mapModel(row!));
  }),
);

/** Сохранение параметров провайдера (кнопка «Сохранить параметры»). */
llmRouter.put(
  '/models/:id',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const existing = await queryOne<LlmModelRow>('SELECT * FROM llm_models WHERE id = ?', [id]);
    if (!existing) throw ApiError.notFound('Модель не найдена');

    const body = parseBody(
      z.object({
        providerName: z.string().trim().min(1).max(100).optional(),
        modelName: z.string().trim().min(1).max(150).optional(),
        modelCode: z.string().trim().min(1).max(100).optional(),
        apiBaseUrl: z.string().trim().url().optional(),
        fallbackUrl: z.string().trim().url().nullable().optional(),
        temperature: z.number().min(0).max(2).optional(),
        maxContextTokens: z.number().int().positive().max(2_000_000).optional(),
        apiKey: z.string().trim().max(300).optional(),
        promptTemplateVersion: z.string().trim().max(50).optional(),
      }),
      req.body,
    );

    if (body.apiKey) {
      setModelKey(id, body.apiKey);
    }

    await run(
      `UPDATE llm_models SET provider_name = ?, model_name = ?, model_code = ?, api_base_url = ?,
              fallback_url = ?, temperature = ?, max_context_tokens = ?, prompt_template_version = ?,
              api_key_masked = ?, last_health_check_at = NOW()
        WHERE id = ?`,
      [
        body.providerName ?? existing.provider_name,
        body.modelName ?? existing.model_name,
        body.modelCode ?? existing.model_code,
        body.apiBaseUrl ?? existing.api_base_url,
        body.fallbackUrl !== undefined ? body.fallbackUrl : existing.fallback_url,
        body.temperature ?? Number(existing.temperature),
        body.maxContextTokens ?? existing.max_context_tokens,
        body.promptTemplateVersion ?? existing.prompt_template_version,
        body.apiKey ? maskSecret(body.apiKey) : existing.api_key_masked ?? null,
        id,
      ],
    );

    const row = await queryOne<LlmModelRow>('SELECT * FROM llm_models WHERE id = ?', [id]);
    res.json(mapModel(row!));
  }),
);

llmRouter.delete(
  '/models/:id',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    await run('DELETE FROM llm_models WHERE id = ?', [id]);
    deleteModelKey(id);
    res.json({ ok: true });
  }),
);

/** Проверить связь (п. 1.15). */
llmRouter.post(
  '/models/:id/check',
  requireRole('ADMIN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const model = await queryOne<LlmModelRow>('SELECT * FROM llm_models WHERE id = ?', [id]);
    if (!model) throw ApiError.notFound('Модель не найдена');
    const body = parseBody(z.object({ apiKey: z.string().trim().max(300).optional() }), req.body ?? {});

    const result = await healthCheck(model, body.apiKey);
    await run('UPDATE llm_models SET status = ?, last_health_check_at = NOW() WHERE id = ?', [
      result.ok ? 'AVAILABLE' : 'ISSUES',
      id,
    ]);
    res.json(result);
  }),
);

/** Тестовый запрос к модели (используется при генерации и для диагностики). */
llmRouter.post(
  '/models/:id/probe',
  requireRole('ADMIN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const result = await callLlm(id, [
      { role: 'system', content: 'Отвечай коротко по-русски.' },
      { role: 'user', content: 'Ответь одним словом: работает.' },
    ]);
    res.json(result);
  }),
);

/** Окно «Мониторинг моделей и исправления» (п. 1.16) — Поддержка и Администратор. */
llmRouter.get(
  '/monitoring',
  requireRole('SUPPORT', 'ADMIN'),
  asyncHandler(async (_req, res) => {
    const rows = await query(
      `SELECT m.id, m.provider_name, m.model_name, m.status, m.prompt_template_version, m.fallback_url,
              m.last_health_check_at, m.is_fallback,
              (SELECT COUNT(*) FROM llm_model_fixes f WHERE f.model_id = m.id) AS fixes_count
         FROM llm_models m
        ORDER BY FIELD(m.status, 'ISSUES', 'AVAILABLE'), m.provider_name`,
    );
    const fixes = await query(
      `SELECT f.id, f.model_id, f.fix_type, f.details, f.status, f.applied_at, u.full_name AS applied_by
         FROM llm_model_fixes f JOIN users u ON u.id = f.applied_by_user_id
        ORDER BY f.applied_at DESC LIMIT 50`,
    );
    res.json({
      models: rows.map((r) => ({
        id: Number(r.id),
        providerName: r.provider_name,
        modelName: r.model_name,
        status: r.status,
        promptTemplateVersion: r.prompt_template_version,
        fallbackUrl: r.fallback_url,
        lastHealthCheckAt: r.last_health_check_at,
        isFallback: Boolean(r.is_fallback),
        fixesCount: Number(r.fixes_count),
      })),
      fixes: fixes.map((f) => ({
        id: Number(f.id),
        modelId: Number(f.model_id),
        fixType: f.fix_type,
        details: f.details,
        status: f.status,
        appliedAt: f.applied_at,
        appliedBy: f.applied_by,
      })),
    });
  }),
);

/** Применить исправление (п. 1.16): обновить шаблон запросов или переключиться на резервную модель. */
llmRouter.post(
  '/monitoring/fix',
  requireRole('SUPPORT', 'ADMIN'),
  asyncHandler(async (req, res) => {
    const body = parseBody(
      z.object({
        modelId: z.number().int().positive(),
        fixType: z.enum(['UPDATE_PROMPT_TEMPLATE', 'SWITCH_FALLBACK', 'RESTART_SERVICE']),
        promptTemplateVersion: z.string().trim().max(50).optional(),
        details: z.string().trim().max(500).optional(),
      }),
      req.body,
    );

    const model = await queryOne<LlmModelRow>('SELECT * FROM llm_models WHERE id = ?', [body.modelId]);
    if (!model) throw ApiError.notFound('Модель не найдена');

    let details = body.details ?? '';
    let applied = true;

    if (body.fixType === 'UPDATE_PROMPT_TEMPLATE') {
      const version = body.promptTemplateVersion?.trim();
      if (!version) throw ApiError.badRequest('Укажите версию шаблона запросов');
      await run('UPDATE llm_models SET prompt_template_version = ?, status = ? WHERE id = ?', [
        version,
        'AVAILABLE',
        model.id,
      ]);
      details = details || `Обновление шаблона запросов до версии ${version}`;
    } else if (body.fixType === 'SWITCH_FALLBACK') {
      if (!model.fallback_url) {
        applied = false;
        details = details || 'Резервный сервер не настроен: укажите адрес локальной модели в настройках';
      } else {
        await run('UPDATE llm_models SET api_base_url = ?, status = ? WHERE id = ?', [
          model.fallback_url,
          'AVAILABLE',
          model.id,
        ]);
        details = details || `Переключение на резервную модель ${model.fallback_url}`;
      }
    } else {
      // RESTART_SERVICE: повторная проверка связи, при успехе статус сбрасывается
      const check = await healthCheck(model);
      applied = check.ok;
      details = details || `Перезапуск сервиса: ${check.message}`;
      await run('UPDATE llm_models SET status = ?, last_health_check_at = NOW() WHERE id = ?', [
        check.ok ? 'AVAILABLE' : 'ISSUES',
        model.id,
      ]);
    }

    if (!applied) {
      await insert(
        'INSERT INTO llm_model_fixes (model_id, applied_by_user_id, fix_type, details, status) VALUES (?, ?, ?, ?, ?)',
        [model.id, req.user!.id, body.fixType as FixType, details, 'FAILED'],
      );
      throw ApiError.badRequest('Не удалось применить исправление');
    }

    const id = await insert(
      'INSERT INTO llm_model_fixes (model_id, applied_by_user_id, fix_type, details, status) VALUES (?, ?, ?, ?, ?)',
      [model.id, req.user!.id, body.fixType as FixType, details, 'APPLIED'],
    );
    const fix = await queryOne(
      `SELECT f.*, u.full_name AS applied_by FROM llm_model_fixes f JOIN users u ON u.id = f.applied_by_user_id WHERE f.id = ?`,
      [id],
    );
    res.status(201).json({
      id: Number(fix!.id),
      modelId: Number(fix!.model_id),
      fixType: fix!.fix_type,
      details: fix!.details,
      status: fix!.status,
      appliedAt: fix!.applied_at,
      appliedBy: fix!.applied_by,
    });
  }),
);
