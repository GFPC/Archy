import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { assertProjectAccess, authenticate } from '../auth.js';
import { storagePaths } from '../config.js';
import { insert, json, query, queryOne, run } from '../db.js';
import { ApiError, asyncHandler, idParam, parseBody } from '../http.js';
import { checkModel, loadModel } from '../services/modelCheck.js';
import {
  DEFAULT_SECTIONS,
  renderSimplePdf,
  renderSpecMarkdown,
} from '../services/exportSpec.js';

export const exportsRouter = Router();
exportsRouter.use(authenticate);

const exportSchema = z.object({
  sections: z
    .array(z.enum(['introduction', 'usecase-diagram', 'use-cases', 'window-map', 'data-model']))
    .min(1, 'Отметьте хотя бы один раздел'),
  formats: z.array(z.enum(['docx', 'pdf', 'md'])).min(1, 'Выберите формат'),
});

interface DocRow {
  id: number;
  project_id: number;
  document_title: string;
  page_count: number;
  sections_json: unknown;
  export_docx_path: string | null;
  export_pdf_path: string | null;
  export_md_path: string | null;
  status: string;
  created_at: Date;
}

function mapDoc(r: DocRow) {
  return {
    id: Number(r.id),
    title: r.document_title,
    pageCount: Number(r.page_count),
    sections: json<{ title: string; selected: boolean }[]>(r.sections_json, []),
    formats: {
      docx: Boolean(r.export_docx_path),
      pdf: Boolean(r.export_pdf_path),
      md: Boolean(r.export_md_path),
    },
    status: r.status,
    createdAt: r.created_at,
  };
}

exportsRouter.get(
  '/projects/:projectId/exports',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const rows = await query<DocRow>(
      `SELECT * FROM generated_documents WHERE project_id = ? AND source = 'MODEL' ORDER BY created_at DESC`,
      [projectId],
    );
    res.json({ items: rows.map(mapDoc) });
  }),
);

exportsRouter.get(
  '/projects/:projectId/export-options',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    res.json({ sections: DEFAULT_SECTIONS });
  }),
);

/** Экспорт ТЗ (п. 1.14): Word, PDF или Markdown. Блокируется при критичных замечаниях. */
exportsRouter.post(
  '/projects/:projectId/export',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    const project = await assertProjectAccess(req, projectId);
    const body = parseBody(exportSchema, req.body);
    const author = { fullName: req.user!.fullName, group: null as string | null };

    const model = await loadModel(projectId);
    const check = checkModel(model);
    if (check.criticalCount > 0) {
      throw new ApiError(
        422,
        'Исправьте критичные замечания модели ТЗ',
        'MODEL_HAS_CRITICAL',
        check.items.filter((i) => i.status === 'CRITICAL'),
      );
    }

    const projectRow = await queryOne<{ usecase_puml: string | null; description: string | null }>(
      'SELECT usecase_puml, description FROM projects WHERE id = ?',
      [projectId],
    );

    const ctx = {
      projectName: project.name,
      description: projectRow?.description ?? null,
      usecasePuml: projectRow?.usecase_puml ?? null,
      model,
      check,
    };

    const markdown = renderSpecMarkdown(ctx, body.sections);
    const dir = path.join(storagePaths.exports, String(projectId));
    fs.mkdirSync(dir, { recursive: true });

    const stamp = Date.now();
    const title = `Техническое задание «${project.name}»`;
    const safeName = `${project.name.replace(/[^\wа-яА-ЯёЁ -]+/gi, '').trim().replace(/\s+/g, '_')}_ТЗ_${stamp}`;

    const paths: { md?: string; pdf?: string; docx?: string } = {};
    if (body.formats.includes('md')) {
      paths.md = path.join(dir, `${safeName}.md`);
      fs.writeFileSync(paths.md, markdown, 'utf8');
    }
    if (body.formats.includes('pdf')) {
      try {
        const pdf = renderSimplePdf(markdown, title);
        paths.pdf = path.join(dir, `${safeName}.pdf`);
        fs.writeFileSync(paths.pdf, pdf);
      } catch {
        throw new ApiError(500, 'Ошибка создания PDF. Документ можно скачать в формате Word', 'PDF_ERROR');
      }
    }
    if (body.formats.includes('docx')) {
      const { buildGostSpecDocx } = await import('../services/gost/specDocx.js');
      const { loadSpecDocInput } = await import('../services/gost/specSource.js');
      const input = await loadSpecDocInput(projectId);
      // титульный лист: название проекта и данные исполнителя
      input.projectName = project.name;
      input.title.student = { role: 'Студент', name: author.fullName, group: '' };
      const buf = await buildGostSpecDocx(input);
      paths.docx = path.join(dir, `${safeName}.docx`);
      fs.writeFileSync(paths.docx, buf);
    }

    const docId = await insert(
      `INSERT INTO generated_documents (project_id, source, document_title, page_count, sections_json,
                                        export_docx_path, export_pdf_path, export_md_path, status)
       VALUES (?, 'MODEL', ?, ?, ?, ?, ?, ?, 'READY_FOR_EXPORT')`,
      [
        projectId,
        title,
        Math.max(1, Math.ceil(markdown.split(/\r?\n/).length / 45)),
        JSON.stringify(
          DEFAULT_SECTIONS.map((s) => ({ order: s.key, title: s.title, selected: body.sections.includes(s.key) })),
        ),
        paths.docx ?? null,
        paths.pdf ?? null,
        paths.md ?? null,
      ],
    );

    const row = await queryOne<DocRow>('SELECT * FROM generated_documents WHERE id = ?', [docId]);
    res.status(201).json(mapDoc(row!));
  }),
);

/** Скачивание файла экспорта. */
exportsRouter.get(
  '/exports/:docId/download/:format',
  asyncHandler(async (req, res) => {
    const docId = idParam(req, 'docId');
    const format = z.enum(['docx', 'pdf', 'md']).parse(req.params.format);
    const row = await queryOne<DocRow>('SELECT * FROM generated_documents WHERE id = ?', [docId]);
    if (!row) throw ApiError.notFound('Документ не найден');
    await assertProjectAccess(req, row.project_id);

    const p =
      format === 'docx' ? row.export_docx_path : format === 'pdf' ? row.export_pdf_path : row.export_md_path;
    if (!p || !fs.existsSync(p)) throw ApiError.notFound('Файл не найден, выполните экспорт заново');

    const mime =
      format === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : format === 'pdf'
          ? 'application/pdf'
          : 'text/markdown; charset=utf-8';
    res.setHeader('Content-Type', mime);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="export.${format}"; filename*=UTF-8''${encodeURIComponent(path.basename(p))}`,
    );
    res.send(fs.readFileSync(p));
  }),
);

/** Текущие замечания модели для окна экспорта. */
exportsRouter.get(
  '/projects/:projectId/model-issues',
  asyncHandler(async (req, res) => {
    const projectId = idParam(req, 'projectId');
    await assertProjectAccess(req, projectId);
    const model = await loadModel(projectId);
    const check = checkModel(model);
    await run('UPDATE projects SET model_check_json = ?, model_checked_at = NOW() WHERE id = ?', [
      JSON.stringify(check),
      projectId,
    ]);
    res.json({ check });
  }),
);
