import { Router } from 'express';
import { z } from 'zod';
import { assertProjectAccess, authenticate } from '../auth.js';
import { insert, json, query, queryOne, run } from '../db.js';
import { ApiError, asyncHandler, idParam, parseBody } from '../http.js';
import type { EntityField } from '../types.js';

export const entitiesRouter = Router();
entitiesRouter.use(authenticate);

const fieldSchema = z.object({
  name: z.string().trim().min(1, 'Укажите имя поля').max(100),
  type: z.string().trim().min(1, 'Укажите тип поля').max(100),
  required: z.boolean().default(true),
  constraints: z.string().trim().max(255).default(''),
});

const entitySchema = z.object({
  name: z.string().trim().min(1, 'Укажите название сущности').max(100),
  description: z.string().trim().max(2000).optional().nullable(),
  fields: z.array(fieldSchema).max(200).default([]),
});

interface Row {
  id: number;
  project_id: number;
  name: string;
  description: string | null;
  fields: unknown;
}

function mapEntity(r: Row) {
  return {
    id: Number(r.id),
    projectId: Number(r.project_id),
    name: r.name,
    description: r.description ?? '',
    fields: json<EntityField[]>(r.fields, []),
  };
}

entitiesRouter.get(
  '/projects/:projectId/entities',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const rows = await query<Row>('SELECT * FROM data_entities WHERE project_id = ? ORDER BY name', [projectId]);
    res.json({ items: rows.map(mapEntity) });
  }),
);

entitiesRouter.post(
  '/projects/:projectId/entities',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const body = parseBody(entitySchema, req.body);
    const exists = await queryOne('SELECT id FROM data_entities WHERE project_id = ? AND name = ?', [
      projectId,
      body.name,
    ]);
    if (exists) throw ApiError.conflict('Такое название уже существует');

    const id = await insert('INSERT INTO data_entities (project_id, name, description, fields) VALUES (?, ?, ?, ?)', [
      projectId,
      body.name,
      body.description ?? null,
      JSON.stringify(body.fields),
    ]);
    const row = await queryOne<Row>('SELECT * FROM data_entities WHERE id = ?', [id]);
    res.status(201).json(mapEntity(row!));
  }),
);

entitiesRouter.put(
  '/entities/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const row = await queryOne<Row>('SELECT * FROM data_entities WHERE id = ?', [id]);
    if (!row) throw ApiError.notFound('Сущность не найдена');
    await assertProjectAccess(req, row.project_id);
    const body = parseBody(entitySchema.partial(), req.body);

    if (body.name && body.name !== row.name) {
      const dup = await queryOne('SELECT id FROM data_entities WHERE project_id = ? AND name = ? AND id <> ?', [
        row.project_id,
        body.name,
        id,
      ]);
      if (dup) throw ApiError.conflict('Такое название уже существует');
    }

    await run('UPDATE data_entities SET name = ?, description = ?, fields = ? WHERE id = ?', [
      body.name ?? row.name,
      body.description !== undefined ? body.description : row.description,
      JSON.stringify(body.fields ?? json<EntityField[]>(row.fields, [])),
      id,
    ]);
    const updated = await queryOne<Row>('SELECT * FROM data_entities WHERE id = ?', [id]);
    res.json(mapEntity(updated!));
  }),
);

entitiesRouter.delete(
  '/entities/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const row = await queryOne<Row>('SELECT * FROM data_entities WHERE id = ?', [id]);
    if (!row) throw ApiError.notFound('Сущность не найдена');
    await assertProjectAccess(req, row.project_id);
    await run('DELETE FROM data_entities WHERE id = ?', [id]);
    res.json({ ok: true });
  }),
);

/** Справочник полей модели данных для выбора входных/выходных данных прецедента. */
entitiesRouter.get(
  '/projects/:projectId/entities/field-options',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const rows = await query<Row>('SELECT * FROM data_entities WHERE project_id = ? ORDER BY name', [projectId]);
    const options = rows.flatMap((e) =>
      json<EntityField[]>(e.fields, []).map((f) => ({
        value: `${e.name}.${f.name}`,
        entity: e.name,
        field: f.name,
        type: f.type,
        required: f.required,
      })),
    );
    res.json({ items: options });
  }),
);
