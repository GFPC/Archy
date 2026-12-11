/**
 * Подготовка данных для документа ТЗ по ГОСТ: читает модель проекта из БД
 * и раскладывает её по разделам эталонного документа (docs/doc.docx).
 */
import fs from 'node:fs';
import path from 'node:path';
import { json, query, queryOne } from '../../db.js';
import { storagePaths } from '../../config.js';
import { loadModel } from '../modelCheck.js';
import { checkModel } from '../modelCheck.js';
import type { AltScenario, EntityField } from '../../types.js';
import type { DocxFigure, SpecDocInput } from './specDocx.js';

/** Размер рисунка в документе: ширина 12 см, высота — по пропорциям, но не выше 20 см. */
const FIGURE_WIDTH_CM = 12;
const FIGURE_MAX_HEIGHT_CM = 20;

/** Читает PNG/JPEG и определяет размеры в пикселях. */
export function imageSize(buf: Buffer): { width: number; height: number; type: 'png' | 'jpg' } | null {
  // PNG: сигнатура + IHDR
  if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), type: 'png' };
  }
  // JPEG: ищем маркер SOF
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buf[i + 1]!;
      const len = buf.readUInt16BE(i + 2);
      // SOF0..SOF15, кроме DHT(C4), JPG(C8), DAC(CC)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), type: 'jpg' };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Готовит рисунок с размерами под ширину текста. */
function makeFigure(absPath: string): DocxFigure | null {
  try {
    if (!fs.existsSync(absPath)) return null;
    const data = fs.readFileSync(absPath);
    const size = imageSize(data);
    if (!size || !size.width || !size.height) return null;
    const widthCm = FIGURE_WIDTH_CM;
    const heightCm = Math.min(FIGURE_MAX_HEIGHT_CM, (size.height / size.width) * widthCm);
    return { data, widthCm, heightCm };
  } catch {
    return null;
  }
}

/** Абсолютный путь макета окна: в БД хранится путь относительно корня проекта. */
function resolveImagePath(rel: string | null): string | null {
  if (!rel) return null;
  const normalized = rel.replace(/\\/g, '/');
  const candidates = [
    path.isAbsolute(rel) ? rel : path.resolve(process.cwd(), rel),
    path.join(storagePaths.windows, path.basename(normalized)),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

interface WindowRow {
  id: number;
  name: string;
  image_path: string | null;
  use_case_ids: unknown;
}

interface ProjectRow {
  name: string;
  description: string | null;
  arch_pattern: string;
  backend_stack: string;
  frontend_stack: string;
  usecase_puml: string | null;
}

/** Заголовок раздела «Введение»: назначение системы и роли. */
function introduction(project: ProjectRow, useCaseCount: number, windowCount: number, entityCount: number) {
  const purpose = [
    `ведение модели технического задания: прецеденты, макеты окон, карта переходов и модель данных (${useCaseCount} прецедентов, ${windowCount} окон, ${entityCount} сущностей);`,
    'проверка полноты модели ТЗ перед передачей в разработку;',
    'генерация каркаса проекта по модели ТЗ;',
    'верификация исходного кода на соответствие модели ТЗ и построение отчёта;',
    'обратное проектирование: восстановление модели ТЗ по исходному коду;',
    'экспорт технического задания в форматах Word, PDF и Markdown.',
  ];
  const roles = [
    'Пользователь: работа с проектами, составление и сопровождение модели ТЗ, генерация каркаса, верификация кода, экспорт ТЗ.',
    'Поддержка: наблюдение за состоянием подключённых языковых моделей и применение исправлений.',
    'Администратор: настройка интеграции с языковыми моделями и параметров их работы.',
  ];
  const intro = [
    `Разрабатывается информационная система проверки соответствия кода и технического задания «${project.name}».`,
    project.description ?? '',
    `Архитектурный шаблон проекта: ${project.arch_pattern}. Стек бэкенда: ${project.backend_stack}. Стек фронтенда: ${project.frontend_stack}.`,
    'Функционирование системы состоит из следующих направлений:',
  ].filter(Boolean);
  return { intro, purpose, roles };
}

/** Собирает входные данные документа ТЗ из базы. */
export async function loadSpecDocInput(projectId: number): Promise<SpecDocInput> {
  const project = await queryOne<ProjectRow>(
    'SELECT name, description, arch_pattern, backend_stack, frontend_stack, usecase_puml FROM projects WHERE id = ?',
    [projectId],
  );
  if (!project) throw new Error('Проект не найден');

  const model = await loadModel(projectId);
  const check = checkModel(model);

  const windowRows = await query<WindowRow>(
    'SELECT id, name, image_path, use_case_ids FROM ui_windows WHERE project_id = ? ORDER BY id',
    [projectId],
  );
  const figures = new Map<number, DocxFigure>();
  for (const w of windowRows) {
    const abs = resolveImagePath(w.image_path);
    if (!abs) continue;
    const fig = makeFigure(abs);
    if (fig) figures.set(Number(w.id), fig);
  }

  const windowsByUseCase = new Map<number, WindowRow[]>();
  for (const w of windowRows) {
    for (const id of json<number[]>(w.use_case_ids, []).map(Number)) {
      const list = windowsByUseCase.get(id) ?? [];
      list.push(w);
      windowsByUseCase.set(id, list);
    }
  }

  const useCases = model.useCases.map((uc) => {
    const alt = json<AltScenario[]>(uc.alt_scenarios, []);
    return {
      code: uc.code,
      title: uc.title,
      actor: uc.actor,
      preconditions: uc.preconditions,
      mainScenario: (uc.main_scenario ?? '')
        .split(/\r?\n/)
        .map((s) => s.trim().replace(/^\d+[.)]\s*/, ''))
        .filter(Boolean),
      postcondition: uc.postcondition,
      alternatives: alt.map((a) => ({ condition: a.condition ?? '', text: a.text ?? '' })),
      inputFields: json<string[]>(uc.input_fields, []),
      outputFields: json<string[]>(uc.output_fields, []),
      // макеты окон вставляются в разделе «Окна», чтобы не дублировать рисунки
      figures: [] as DocxFigure[],
    };
  });

  const windowUseCaseTitles = (w: WindowRow) => {
    const ids = json<number[]>(w.use_case_ids, []).map(Number);
    return model.useCases.filter((uc) => ids.includes(Number(uc.id))).map((uc) => `${uc.code} ${uc.title}`);
  };

  const windows = windowRows.map((w) => ({
    name: w.name,
    useCases: windowUseCaseTitles(w),
    figure: figures.get(Number(w.id)) ?? null,
  }));

  const transitions = model.transitions.map((t) => ({
    from: t.from_name,
    to: t.to_name,
    action: t.action,
    condition: t.transition_condition,
    useCaseCode: model.useCases.find((u) => Number(u.id) === Number(t.use_case_id))?.code ?? null,
  }));

  const entities = model.entities.map((e) => ({
    name: e.name,
    description: e.description,
    fields: json<EntityField[]>(e.fields, []).map((f) => ({
      name: f.name,
      type: f.type,
      required: Boolean(f.required),
      constraints: f.constraints ?? '',
    })),
  }));

  const { intro, purpose, roles } = introduction(project, useCases.length, windows.length, entities.length);

  return {
    projectName: project.name,
    description: project.description,
    introduction: intro,
    purpose,
    roles,
    useCases,
    windows,
    transitions,
    entities,
    title: {
      institute: 'Институт космических и информационных технологий',
      department: 'Прикладная информатика',
      documentType: 'Отчет о практической работе',
      city: 'Красноярск',
      year: String(new Date().getFullYear()),
    },
    check: {
      criticalCount: check.criticalCount,
      warningCount: check.warningCount,
      passedCount: check.passedCount,
    },
    generatedAt: new Date(),
  };
}
