import { Router } from 'express';
import { z } from 'zod';
import { assertProjectAccess, authenticate } from '../auth.js';
import { insert, query, queryOne, run } from '../db.js';
import { ApiError, asyncHandler, idParam, parseBody } from '../http.js';

export const transitionsRouter = Router();
transitionsRouter.use(authenticate);

const transitionSchema = z.object({
  fromWindowId: z.number().int().positive(),
  toWindowId: z.number().int().positive(),
  action: z.string().trim().min(1, 'Укажите действие перехода').max(255),
  condition: z.string().trim().max(255).optional().nullable(),
  useCaseId: z.number().int().positive().nullable().optional(),
});

interface Row {
  id: number;
  from_window_id: number;
  to_window_id: number;
  action: string;
  transition_condition: string | null;
  use_case_id: number | null;
  from_name: string;
  to_name: string;
}

function mapTransition(r: Row) {
  return {
    id: Number(r.id),
    fromWindowId: Number(r.from_window_id),
    toWindowId: Number(r.to_window_id),
    fromWindowName: r.from_name,
    toWindowName: r.to_name,
    action: r.action,
    condition: r.transition_condition ?? '',
    useCaseId: r.use_case_id === null ? null : Number(r.use_case_id),
  };
}

const selectSql = `SELECT t.*, f.name AS from_name, w.name AS to_name
                     FROM window_transitions t
                     JOIN ui_windows f ON f.id = t.from_window_id
                     JOIN ui_windows w ON w.id = t.to_window_id`;

transitionsRouter.get(
  '/projects/:projectId/transitions',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const rows = await query<Row>(`${selectSql} WHERE f.project_id = ? ORDER BY t.id`, [projectId]);
    res.json({ items: rows.map(mapTransition) });
  }),
);

transitionsRouter.post(
  '/projects/:projectId/transitions',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const body = parseBody(transitionSchema, req.body);

    const windows = await query<{ id: number }>('SELECT id FROM ui_windows WHERE project_id = ?', [projectId]);
    const ids = new Set(windows.map((w) => Number(w.id)));
    if (!ids.has(body.fromWindowId) || !ids.has(body.toWindowId)) {
      throw ApiError.badRequest('Исходное и целевое окна должны принадлежать проекту');
    }
    if (body.fromWindowId === body.toWindowId) {
      throw ApiError.badRequest('Исходное и целевое окна не должны совпадать');
    }
    if (body.useCaseId) {
      const uc = await queryOne('SELECT id FROM use_cases WHERE id = ? AND project_id = ?', [body.useCaseId, projectId]);
      if (!uc) throw ApiError.badRequest('Прецедент не найден в проекте');
    }

    const id = await insert(
      `INSERT INTO window_transitions (from_window_id, to_window_id, action, transition_condition, use_case_id)
       VALUES (?, ?, ?, ?, ?)`,
      [body.fromWindowId, body.toWindowId, body.action, body.condition ?? null, body.useCaseId ?? null],
    );
    const row = await queryOne<Row>(`${selectSql} WHERE t.id = ?`, [id]);
    res.status(201).json(mapTransition(row!));
  }),
);

transitionsRouter.put(
  '/transitions/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const existing = await queryOne<Row>(`${selectSql} WHERE t.id = ?`, [id]);
    if (!existing) throw ApiError.notFound('Переход не найден');
    const project = await queryOne<{ project_id: number }>('SELECT project_id FROM ui_windows WHERE id = ?', [
      existing.from_window_id,
    ]);
    await assertProjectAccess(req, project!.project_id);

    const body = parseBody(transitionSchema.partial(), req.body);
    await run(
      `UPDATE window_transitions SET from_window_id = ?, to_window_id = ?, action = ?,
              transition_condition = ?, use_case_id = ? WHERE id = ?`,
      [
        body.fromWindowId ?? existing.from_window_id,
        body.toWindowId ?? existing.to_window_id,
        body.action ?? existing.action,
        body.condition !== undefined ? body.condition : existing.transition_condition,
        body.useCaseId !== undefined ? body.useCaseId : existing.use_case_id,
        id,
      ],
    );
    const row = await queryOne<Row>(`${selectSql} WHERE t.id = ?`, [id]);
    res.json(mapTransition(row!));
  }),
);

transitionsRouter.delete(
  '/transitions/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const existing = await queryOne<Row>(`${selectSql} WHERE t.id = ?`, [id]);
    if (!existing) throw ApiError.notFound('Переход не найден');
    const project = await queryOne<{ project_id: number }>('SELECT project_id FROM ui_windows WHERE id = ?', [
      existing.from_window_id,
    ]);
    await assertProjectAccess(req, project!.project_id);
    await run('DELETE FROM window_transitions WHERE id = ?', [id]);
    res.json({ ok: true });
  }),
);
