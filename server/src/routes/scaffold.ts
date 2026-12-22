import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { assertProjectAccess, authenticate } from '../auth.js';
import { insert, json, query, queryOne, run } from '../db.js';
import { ApiError, asyncHandler, idParam, parseBody } from '../http.js';
import { clearStale } from '../services/staleness.js';
import {
  generateBackendSkeleton,
  generateFrontendSkeleton,
  type GeneratedFile,
  type ScaffoldProject,
  type ScaffoldUseCase,
} from '../services/scaffold.js';
import { callLlm, extractJson, LlmUnavailableError } from '../services/llm.js';
import { getModelKey } from '../services/vault.js';

export const scaffoldRouter = Router();
scaffoldRouter.use(authenticate);

interface FileRow {
  id: number;
  project_id: number;
  file_path: string;
  file_name: string;
  language: string;
  content: string;
  file_size_bytes: number;
  is_modified: number;
  updated_at: Date;
}

function mapFile(r: FileRow) {
  return {
    id: Number(r.id),
    path: r.file_path,
    name: r.file_name,
    language: r.language,
    size: Number(r.file_size_bytes),
    isModified: Boolean(r.is_modified),
    updatedAt: r.updated_at,
  };
}

/** Дерево файлов каркаса (п. 1.9). */
scaffoldRouter.get(
  '/projects/:projectId/files',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    const project = await assertProjectAccess(req, projectId);
    const files = await query<FileRow>('SELECT * FROM project_files WHERE project_id = ? ORDER BY file_path', [projectId]);
    res.json({
      scaffoldingStatus: (await queryOne<{ scaffolding_status: string }>('SELECT scaffolding_status FROM projects WHERE id = ?', [projectId]))!.scaffolding_status,
      modifiedCount: files.filter((f) => f.is_modified).length,
      project: project.name,
      items: files.map(mapFile),
    });
  }),
);

scaffoldRouter.get(
  '/files/:fileId',
  asyncHandler(async (req, res) => {
    const fileId = idParam(req, 'fileId');
    const row = await queryOne<FileRow>('SELECT * FROM project_files WHERE id = ?', [fileId]);
    if (!row) throw ApiError.notFound('Файл не найден');
    await assertProjectAccess(req, row.project_id);
    res.json({ ...mapFile(row), content: row.content });
  }),
);

const fileUpdateSchema = z.object({ content: z.string().max(2_000_000) });

scaffoldRouter.put(
  '/files/:fileId',
  asyncHandler(async (req, res) => {
    const fileId = idParam(req, 'fileId');
    const row = await queryOne<FileRow>('SELECT * FROM project_files WHERE id = ?', [fileId]);
    if (!row) throw ApiError.notFound('Файл не найден');
    await assertProjectAccess(req, row.project_id);
    const body = parseBody(fileUpdateSchema, req.body);
    await run('UPDATE project_files SET content = ?, file_size_bytes = ?, is_modified = TRUE WHERE id = ?', [
      body.content,
      Buffer.byteLength(body.content, 'utf8'),
      fileId,
    ]);
    const updated = await queryOne<FileRow>('SELECT * FROM project_files WHERE id = ?', [fileId]);
    res.json({ ...mapFile(updated!), content: updated!.content });
  }),
);

/** Генерация каркаса проекта (п. 1.9). */
scaffoldRouter.post(
  '/projects/:projectId/scaffold/generate',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    const project = await assertProjectAccess(req, projectId);
    const body = parseBody(
      z.object({
        useCaseIds: z.array(z.number().int().positive()).min(1, 'Отметьте прецеденты для генерации каркаса'),
        force: z.boolean().default(false),
        useLlm: z.boolean().default(true),
      }),
      req.body,
    );

    const projectRow = await queryOne<{
      model_status: string;
      model_check_json: unknown;
      llm_model_id: number | null;
      scaffolding_status: string;
    }>('SELECT model_status, model_check_json, llm_model_id, scaffolding_status FROM projects WHERE id = ?', [projectId]);
    if (!projectRow) throw ApiError.notFound('Проект не найден');

    // Предусловие: модель проверена на полноту (п. 1.8)
    const check = json<{ criticalCount?: number } | null>(projectRow.model_check_json, null);
    if (projectRow.model_status !== 'READY' || (check && (check.criticalCount ?? 1) > 0)) {
      throw new ApiError(
        422,
        'Модель ТЗ неполна: завершите редактирование и выполните проверку полноты',
        'MODEL_INCOMPLETE',
      );
    }

    // Есть файлы, изменённые вручную — требуем подтверждение
    const modified = await queryOne<{ n: number }>(
      'SELECT COUNT(*) AS n FROM project_files WHERE project_id = ? AND is_modified = TRUE',
      [projectId],
    );
    if (!body.force && Number(modified?.n ?? 0) > 0) {
      throw new ApiError(
        409,
        'Изменённые вручную файлы будут перезаписаны. Продолжить?',
        'HAS_MODIFIED_FILES',
        { modifiedCount: Number(modified!.n) },
      );
    }

    const useCases = await query<ScaffoldUseCase>(
      `SELECT id, code, title, actor, preconditions, main_scenario, postcondition, alt_scenarios, input_fields, output_fields
         FROM use_cases WHERE project_id = ? AND id IN (${body.useCaseIds.map(() => '?').join(',')})
        ORDER BY code`,
      [projectId, ...body.useCaseIds],
    );
    if (useCases.length === 0) throw ApiError.badRequest('Выбранные прецеденты не найдены в проекте');

    const entities = await query<{ name: string; description: string | null; fields: unknown }>(
      'SELECT name, description, fields FROM data_entities WHERE project_id = ? ORDER BY name',
      [projectId],
    );
    const windows = await query<{ name: string }>('SELECT name FROM ui_windows WHERE project_id = ? ORDER BY id', [
      projectId,
    ]);
    const transitions = await query<{ action: string; from_name: string; to_name: string }>(
      `SELECT t.action, f.name AS from_name, w.name AS to_name
         FROM window_transitions t
         JOIN ui_windows f ON f.id = t.from_window_id
         JOIN ui_windows w ON w.id = t.to_window_id
        WHERE f.project_id = ? ORDER BY t.id`,
      [projectId],
    );

    await run('UPDATE projects SET scaffolding_status = ? WHERE id = ?', ['IN_PROGRESS', projectId]);

    const scaffoldProject: ScaffoldProject = {
      id: projectId,
      name: project.name,
      description: null,
      arch_pattern: (await queryOne<{ arch_pattern: string }>('SELECT arch_pattern FROM projects WHERE id = ?', [projectId]))!.arch_pattern,
      backend_stack: (await queryOne<{ backend_stack: string }>('SELECT backend_stack FROM projects WHERE id = ?', [projectId]))!.backend_stack,
      frontend_stack: (await queryOne<{ frontend_stack: string }>('SELECT frontend_stack FROM projects WHERE id = ?', [projectId]))!.frontend_stack,
    };

    // 1) Базовый каркас всегда строится детерминированно
    let files: GeneratedFile[] = [
      ...generateBackendSkeleton(scaffoldProject, useCases, entities),
      ...generateFrontendSkeleton(scaffoldProject, windows, transitions),
    ];

    // 2) LLM уточняет структуру, если она настроена (есть ключ) и включена (п. 1.9)
    const llmModelId = projectRow.llm_model_id;
    const llmReady = Boolean(llmModelId) && Boolean(getModelKey(Number(llmModelId)));
    if (body.useLlm && llmModelId && llmReady) {
      try {
        files = await refineWithLlm(llmModelId, scaffoldProject, useCases, entities, windows, files);
      } catch (e) {
        if (e instanceof LlmUnavailableError) {
          await run('UPDATE projects SET scaffolding_status = ? WHERE id = ?', ['FAILED', projectId]);
          throw new ApiError(503, e.message, 'LLM_UNAVAILABLE');
        }
        // LLM ответила некорректно — оставляем базовый каркас, помечая генерацию как выполненную без LLM
        files = files.concat([
          {
            path: 'backend/LLM_NOTE.txt',
            name: 'LLM_NOTE.txt',
            language: 'text',
            content: `LLM не смогла уточнить структуру (${e instanceof Error ? e.message : 'ошибка'}). Использован базовый каркас.`,
            size: 0,
          },
        ]);
      }
    }

    // 3) Сохраняем файлы (перезаписывая нередактированные; ручные правки заменяем при force)
    await run('DELETE FROM project_files WHERE project_id = ? AND is_modified = FALSE', [projectId]);
    const kept = new Set(
      (await query<{ file_path: string }>('SELECT file_path FROM project_files WHERE project_id = ?', [projectId])).map(
        (r) => r.file_path,
      ),
    );

    for (const f of files) {
      if (kept.has(f.path)) continue; // ручные правки не трогаем, даже при force — их перезапись отдельной кнопкой
      await insert(
        'INSERT INTO project_files (project_id, file_path, file_name, language, content, file_size_bytes) VALUES (?, ?, ?, ?, ?, ?)',
        [projectId, f.path, f.name, f.language, f.content, f.size],
      );
    }

    await run('UPDATE projects SET scaffolding_status = ? WHERE id = ?', ['GENERATED', projectId]);
    await clearStale(projectId, 'SCAFFOLD');

    const saved = await query<FileRow>('SELECT * FROM project_files WHERE project_id = ? ORDER BY file_path', [projectId]);
    res.json({
      generated: files.length,
      items: saved.map(mapFile),
      llmUsed: body.useLlm && llmReady,
    });
  }),
);

/** Перезапись файла, изменённого вручную, последней сгенерированной версией. */
scaffoldRouter.post(
  '/files/:fileId/revert',
  asyncHandler(async (req, res) => {
    const fileId = idParam(req, 'fileId');
    const row = await queryOne<FileRow>('SELECT * FROM project_files WHERE id = ?', [fileId]);
    if (!row) throw ApiError.notFound('Файл не найден');
    await assertProjectAccess(req, row.project_id);
    await run('UPDATE project_files SET is_modified = FALSE WHERE id = ?', [fileId]);
    res.json({ ok: true, hint: 'Файл будет заменён при следующей генерации каркаса' });
  }),
);

// ---------- ZIP (п. 1.9 «Скачать ZIP проекта») ----------
function crc32(buf: Buffer): number {
  let table = crcTable;
  if (!table) {
    table = crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
let crcTable: Uint32Array | null = null;

function dosDateTime(d: Date): { time: number; date: number } {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

export function buildZip(entries: { path: string; data: Buffer }[]): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.path.replace(/\\/g, '/'), 'utf8');
    const data = entry.data;
    const crc = crc32(data);
    const { time, date } = dosDateTime(new Date());

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(date, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cd, nameBuf]));

    offset += 30 + nameBuf.length + data.length;
  }

  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...chunks, centralBuf, eocd]);
}

scaffoldRouter.get(
  '/projects/:projectId/scaffold/download',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    const project = await assertProjectAccess(req, projectId);
    const files = await query<FileRow>('SELECT * FROM project_files WHERE project_id = ? ORDER BY file_path', [projectId]);
    if (files.length === 0) throw ApiError.badRequest('Каркас не сгенерирован: запустите генерацию');
    try {
      const zip = buildZip(files.map((f) => ({ path: f.file_path, data: Buffer.from(f.content, 'utf8') })));
      const fname = `${project.name.replace(/[^\wа-яА-ЯёЁ -]+/gi, '').trim().replace(/\s+/g, '_') || 'project'}_skeleton.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="skeleton.zip"; filename*=UTF-8''${encodeURIComponent(fname)}`);
      res.send(zip);
    } catch (e) {
      throw new ApiError(500, 'Ошибка архивации файлов. Повторите попытку', 'ZIP_ERROR', e instanceof Error ? e.message : e);
    }
  }),
);

// ---------- LLM-уточнение структуры ----------
async function refineWithLlm(
  modelId: number,
  project: ScaffoldProject,
  useCases: ScaffoldUseCase[],
  entities: { name: string; fields: unknown }[],
  windows: { name: string }[],
  baseFiles: GeneratedFile[],
): Promise<GeneratedFile[]> {
  const prompt = [
    `Проект: ${project.name}. Архитектурный шаблон: ${project.arch_pattern}.`,
    `Бэкенд: ${project.backend_stack}. Фронтенд: ${project.frontend_stack}.`,
    `Прецеденты: ${useCases.map((u) => `${u.code} «${u.title}» (актор: ${u.actor})`).join('; ')}.`,
    `Сущности: ${entities.map((e) => `${e.name}[${json<{ name: string }[]>(e.fields, []).map((f) => f.name).join(',')}]`).join('; ')}.`,
    `Окна: ${windows.map((w) => w.name).join('; ') || 'не заданы'}.`,
    'Предложи дополнительные файлы каркаса (инфраструктура, конфиги, доп. модули) сверх базового списка.',
    'Ответ — строго JSON: {"files":[{"path":"...", "language":"...", "content":"..."}]}. Не дублируй существующие пути:',
    baseFiles.map((f) => f.path).join(', '),
  ].join('\n');

  const result = await callLlm(modelId, [
    {
      role: 'system',
      content:
        'Ты — помощник по генерации каркасов проектов. Отвечаешь только валидным JSON по указанной схеме, без комментариев.',
    },
    { role: 'user', content: prompt },
  ], { json: true });

  const parsed = extractJson<{ files?: { path?: string; language?: string; content?: string }[] }>(result.text);
  if (!parsed?.files?.length) throw new Error('LLM вернула пустой или невалидный ответ');

  const existing = new Set(baseFiles.map((f) => f.path));
  const extra: GeneratedFile[] = [];
  for (const f of parsed.files) {
    if (!f.path || typeof f.content !== 'string') continue;
    const cleanPath = f.path.replace(/^\/+/, '').replace(/\.\./g, '');
    if (!cleanPath || existing.has(cleanPath)) continue;
    existing.add(cleanPath);
    extra.push({
      path: cleanPath,
      name: cleanPath.split('/').pop() ?? cleanPath,
      language: f.language ?? 'text',
      content: f.content,
      size: Buffer.byteLength(f.content, 'utf8'),
    });
    if (extra.length >= 20) break; // ограничиваем дополнения LLM
  }
  return [...baseFiles, ...extra];
}
