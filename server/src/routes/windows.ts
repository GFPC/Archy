import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { z } from 'zod';
import { assertProjectAccess, authenticate } from '../auth.js';
import { config, storagePaths } from '../config.js';
import { insert, json, query, queryOne, run } from '../db.js';
import { ApiError, asyncHandler, idParam, parseBody } from '../http.js';

export const windowsRouter = Router();
windowsRouter.use(authenticate);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, storagePaths.windows),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: config.maxWindowImageBytes },
  fileFilter: (_req, file, cb) => {
    const ok = ['image/png', 'image/jpeg'].includes(file.mimetype);
    cb(null, ok);
  },
});

interface WindowRow {
  id: number;
  project_id: number;
  name: string;
  image_path: string | null;
  use_case_ids: unknown;
  map_x: number | null;
  map_y: number | null;
}

function mapWindow(r: WindowRow) {
  const rel = r.image_path ? r.image_path.replace(/\\/g, '/') : null;
  const exists = Boolean(rel && fs.existsSync(rel));
  return {
    id: Number(r.id),
    projectId: Number(r.project_id),
    name: r.name,
    imagePath: rel,
    imageUrl: exists && rel ? `/api/files/windows/${path.basename(rel)}` : null,
    useCaseIds: json<number[]>(r.use_case_ids, []).map(Number),
    mapX: r.map_x,
    mapY: r.map_y,
  };
}

async function loadWindow(id: number): Promise<WindowRow> {
  const row = await queryOne<WindowRow>('SELECT * FROM ui_windows WHERE id = ?', [id]);
  if (!row) throw ApiError.notFound('Окно не найдено');
  return row;
}

const windowSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название окна').max(255),
  useCaseIds: z.array(z.number().int().positive()).max(200).optional(),
  mapX: z.number().int().nullable().optional(),
  mapY: z.number().int().nullable().optional(),
});

/** Список окон проекта (п. 1.5). */
windowsRouter.get(
  '/projects/:projectId/windows',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const rows = await query<WindowRow>('SELECT * FROM ui_windows WHERE project_id = ? ORDER BY id', [projectId]);
    res.json({ items: rows.map(mapWindow) });
  }),
);

windowsRouter.post(
  '/projects/:projectId/windows',
  upload.single('image'),
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const file = req.file;
    if (!file) throw ApiError.badRequest('Загрузите изображение в формате PNG или JPG');

    const body = parseBody(
      z.object({
        name: z.string().trim().min(1, 'Укажите название окна').max(255),
        useCaseIds: z.string().optional(),
      }),
      req.body,
    );

    const exists = await queryOne('SELECT id FROM ui_windows WHERE project_id = ? AND name = ?', [projectId, body.name]);
    if (exists) throw ApiError.conflict('Окно с таким названием уже существует');

    const useCaseIds = body.useCaseIds ? (JSON.parse(body.useCaseIds) as number[]) : [];
    const id = await insert(
      'INSERT INTO ui_windows (project_id, name, image_path, use_case_ids, map_x, map_y) VALUES (?, ?, ?, ?, NULL, NULL)',
      [projectId, body.name, file.path, JSON.stringify(useCaseIds)],
    );
    res.status(201).json(mapWindow(await loadWindow(id)));
  }),
);

windowsRouter.put(
  '/windows/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const row = await loadWindow(id);
    await assertProjectAccess(req, row.project_id);
    const body = parseBody(windowSchema.partial(), req.body);
    await run(
      'UPDATE ui_windows SET name = ?, use_case_ids = ?, map_x = ?, map_y = ? WHERE id = ?',
      [
        body.name ?? row.name,
        JSON.stringify(body.useCaseIds ?? json<number[]>(row.use_case_ids, [])),
        body.mapX !== undefined ? body.mapX : row.map_x,
        body.mapY !== undefined ? body.mapY : row.map_y,
        id,
      ],
    );
    res.json(mapWindow(await loadWindow(id)));
  }),
);

/** Замена макета (кнопка «Заменить макет»). */
windowsRouter.post(
  '/windows/:id/image',
  upload.single('image'),
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const row = await loadWindow(id);
    await assertProjectAccess(req, row.project_id);
    if (!req.file) throw ApiError.badRequest('Загрузите изображение в формате PNG или JPG');
    if (row.image_path && fs.existsSync(row.image_path)) {
      try {
        fs.unlinkSync(row.image_path);
      } catch {
        /* файл мог быть удалён вручную */
      }
    }
    await run('UPDATE ui_windows SET image_path = ? WHERE id = ?', [req.file.path, id]);
    res.json(mapWindow(await loadWindow(id)));
  }),
);

windowsRouter.delete(
  '/windows/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const row = await loadWindow(id);
    await assertProjectAccess(req, row.project_id);
    await run('DELETE FROM ui_windows WHERE id = ?', [id]);
    if (row.image_path && fs.existsSync(row.image_path)) {
      try {
        fs.unlinkSync(row.image_path);
      } catch {
        /* игнорируем */
      }
    }
    res.json({ ok: true });
  }),
);

/** Пакетное сохранение положений окон на карте переходов (п. 1.6). */
windowsRouter.post(
  '/projects/:projectId/windows/layout',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const body = parseBody(
      z.object({
        positions: z.array(z.object({ id: z.number().int().positive(), x: z.number().int(), y: z.number().int() })),
      }),
      req.body,
    );
    for (const p of body.positions) {
      await run('UPDATE ui_windows SET map_x = ?, map_y = ? WHERE id = ? AND project_id = ?', [
        p.x,
        p.y,
        p.id,
        projectId,
      ]);
    }
    const rows = await query<WindowRow>('SELECT * FROM ui_windows WHERE project_id = ? ORDER BY id', [projectId]);
    res.json({ items: rows.map(mapWindow) });
  }),
);
