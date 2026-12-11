/**
 * Сборка документа ТЗ по ГОСТ 7.32 (эталон — docs/doc.docx).
 *
 * Структура: титульный лист → содержание → ВВЕДЕНИЕ → разделы 1…N.
 * Нумерация рисунков и перекрёстные ссылки («рисунок 3») проставляются
 * по порядку, как в эталоне.
 */
import {
  AlignmentType,
  Document,
  Footer,
  ImageRun,
  PageBreak,
  PageNumber,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TableOfContents,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import {
  FONT,
  LINE,
  NUMBERING,
  PAGE,
  PARAGRAPH_STYLES,
  SIZE,
  cm,
  figureCaption,
} from './docStyles.js';

/** Макет окна для вставки в документ. */
export interface DocxFigure {
  /** PNG или JPEG */
  data: Buffer;
  widthCm: number;
  heightCm: number;
}

export interface DocxUseCase {
  code: string;
  title: string;
  actor: string;
  preconditions: string | null;
  mainScenario: string[];
  postcondition: string | null;
  alternatives: { condition: string; text: string }[];
  inputFields: string[];
  outputFields: string[];
  /** макеты окон, в которых выполняется прецедент */
  figures: DocxFigure[];
}

export interface DocxEntity {
  name: string;
  description: string | null;
  fields: { name: string; type: string; required: boolean; constraints: string }[];
}

export interface DocxWindow {
  name: string;
  useCases: string[];
  figure: DocxFigure | null;
}

export interface DocxTransition {
  from: string;
  to: string;
  action: string;
  condition: string | null;
  useCaseCode: string | null;
}

export interface SpecDocInput {
  projectName: string;
  description: string | null;
  /** вводная часть: назначение системы и роли */
  introduction: string[];
  roles: string[];
  purpose: string[];
  useCases: DocxUseCase[];
  windows: DocxWindow[];
  transitions: DocxTransition[];
  entities: DocxEntity[];
  /** титульный лист */
  title: {
    organization?: string;
    institute?: string;
    department?: string;
    documentType?: string;
    city?: string;
    year?: string;
    teacher?: { role: string; name: string };
    student?: { role: string; name: string; group?: string };
  };
  /** сведения о проверке полноты модели */
  check: { criticalCount: number; warningCount: number; passedCount: number } | null;
  /** дата формирования, по умолчанию текущая */
  generatedAt?: Date;
}

const p = (
  text: string,
  opts: { style?: string; bold?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; after?: number; before?: number; size?: number } = {},
) =>
  new Paragraph({
    style: opts.style ?? 'Text1',
    alignment: opts.align,
    spacing: opts.after !== undefined || opts.before !== undefined ? { after: opts.after ?? 0, before: opts.before ?? 0, line: LINE, lineRule: 'auto' } : undefined,
    children: [new TextRun({ text, bold: opts.bold, size: opts.size })],
  });

/** Убирает точку в конце, чтобы не получалось «..» при добавлении своей. */
const noDot = (s: string) => s.trim().replace(/\.+$/, '');

/** Абзац вида «Метка: значение.» — точка ставится один раз. */
const labelled = (label: string, value: string | null | undefined) =>
  value && value.trim() ? p(`${label}: ${noDot(value)}.`) : null;

const empty = (after = 0) => new Paragraph({ style: 'Text1', spacing: { after, line: LINE, lineRule: 'auto' }, children: [] });

/** Абзац с шагом сценария: нумерация «1)». */
const step = (text: string) => new Paragraph({ style: 'Text1', numbering: { reference: 'steps', level: 0 }, children: [new TextRun(text)] });

/** Элемент маркированного списка «–». */
const dash = (text: string) => new Paragraph({ style: 'Text1', numbering: { reference: 'dashes', level: 0 }, children: [new TextRun(text)] });

/** Рисунок по центру с подписью «Рисунок N — Название». */
function figure(fig: DocxFigure, n: number, title: string): Paragraph[] {
  const width = cm(fig.widthCm);
  const height = cm(fig.heightCm);
  return [
    new Paragraph({
      style: 'Title0',
      spacing: { before: 120, after: 0, line: LINE, lineRule: 'auto' },
      children: [
        new ImageRun({
          type: fig.data[0] === 0xff && fig.data[1] === 0xd8 ? 'jpg' : 'png',
          data: fig.data,
          transformation: { width, height },
        }),
      ],
    }),
    new Paragraph({ style: 'Caption1', children: [new TextRun(figureCaption(n, title))] }),
  ];
}

/** Титульный лист по образцу СФУ. */
function titlePage(input: SpecDocInput): Paragraph[] {
  const t = input.title;
  const out: Paragraph[] = [];
  const centered = (text: string, bold = false, size?: number) =>
    out.push(p(text, { style: 'Title0', bold, align: AlignmentType.CENTER, size }));

  centered('Министерство науки и высшего образования РФ');
  centered('Федеральное государственное автономное');
  centered('образовательное учреждение высшего образования');
  centered('«СИБИРСКИЙ ФЕДЕРАЛЬНЫЙ УНИВЕРСИТЕТ»', true);
  out.push(empty());
  if (t.institute) centered(t.institute);
  centered('институт', false, 20);
  if (t.department) centered(t.department);
  centered('кафедра', false, 20);
  out.push(empty(), empty(), empty(), empty());
  centered((t.documentType ?? 'ОТЧЕТ О ПРАКТИЧЕСКОЙ РАБОТЕ').toUpperCase(), true, 32);
  centered(input.projectName, true);
  centered('тема', false, 20);
  out.push(empty(), empty(), empty());

  const signRow = (role: string, value: string, label: string) =>
    new Paragraph({
      style: 'Normal',
      alignment: AlignmentType.LEFT,
      tabStops: [
        { type: 'left', position: cm(9) },
        { type: 'left', position: cm(11.4) },
      ],
      children: [
        new TextRun(role),
        new TextRun({ children: ['\t'], bold: false }),
        new TextRun('____________'),
        new TextRun('\t'),
        new TextRun(value),
      ],
    });

  if (t.teacher) out.push(signRow(t.teacher.role, t.teacher.name, 'подпись, дата'));
  out.push(
    new Paragraph({
      style: 'Normal',
      children: [new TextRun({ text: 'подпись, дата', size: 20 }), new TextRun({ text: '\t', size: 20 }), new TextRun({ text: '\t\tинициалы, фамилия', size: 20 })],
    }),
  );
  if (t.student) out.push(signRow(t.student.role, t.student.name, 'подпись, дата'));
  out.push(
    new Paragraph({
      style: 'Normal',
      children: [
        new TextRun({ text: t.student?.group ?? 'номер группы, зачетной книжки', size: 20 }),
        new TextRun({ text: '\tподпись, дата', size: 20 }),
        new TextRun({ text: '\t\tинициалы, фамилия', size: 20 }),
      ],
    }),
  );
  out.push(empty(), empty(), empty());
  centered(`${t.city ?? 'Красноярск'} ${t.year ?? new Date().getFullYear()}`);
  return out;
}

/** Таблица «Поле | Тип | Обязательное | Ограничение» по модели данных. */
function fieldsTable(fields: DocxEntity['fields']): Table {
  const cell = (text: string, bold = false) =>
    new TableCell({
      verticalAlign: VerticalAlign.CENTER,
      children: [new Paragraph({ spacing: { after: 0, line: LINE, lineRule: 'auto' }, children: [new TextRun({ text, bold, size: SIZE.small })] })],
    });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ tableHeader: true, children: ['Поле', 'Тип', 'Обязательное', 'Ограничение'].map((h) => cell(h, true)) }),
      ...fields.map((f) => new TableRow({ children: [cell(f.name), cell(f.type), cell(f.required ? 'да' : 'нет'), cell(f.constraints || '—')] })),
    ],
  });
}

/** Собирает документ ТЗ. */
export async function buildGostSpecDocx(input: SpecDocInput): Promise<Buffer> {
  const children: (Paragraph | Table | TableOfContents)[] = [];
  let figureNo = 0;

  // ---- титульный лист
  children.push(...titlePage(input));
  children.push(new Paragraph({ children: [new PageBreak()] }));

  // ---- содержание
  children.push(new Paragraph({ style: 'Heading1', children: [new TextRun('СОДЕРЖАНИЕ')] }));
  children.push(
    new TableOfContents('Содержание', {
      hyperlink: true,
      headingStyleRange: '1-2',
      stylesWithLevels: [],
    }),
  );
  children.push(new Paragraph({ children: [new PageBreak()] }));

  // ---- введение
  children.push(new Paragraph({ style: 'Heading1', children: [new TextRun('ВВЕДЕНИЕ')] }));
  for (const line of input.introduction) children.push(p(line));
  if (input.purpose.length) {
    children.push(p('Назначение системы:'));
    for (const line of input.purpose) children.push(dash(line));
  }
  if (input.roles.length) {
    children.push(p('Роли пользователей:'));
    for (const line of input.roles) children.push(dash(line));
  }
  if (input.check) {
    children.push(
      p(
        `Результат проверки полноты модели ТЗ: критичных замечаний — ${input.check.criticalCount}, ` +
          `замечаний — ${input.check.warningCount}, пройдено проверок — ${input.check.passedCount}.`,
      ),
    );
  }

  // ---- раздел 1: прецеденты и окна
  children.push(new Paragraph({ style: 'Heading2', children: [new TextRun('1 Модель ТЗ и сценарии работы')] }));

  let n = 0;
  for (const uc of input.useCases) {
    n += 1;
    children.push(new Paragraph({ style: 'Heading2', children: [new TextRun(`1.${n} ${uc.title}`)] }));
    children.push(p(`Название прецедента: ${noDot(uc.title)}.`));
    const pre = labelled('Предусловия', uc.preconditions);
    if (pre) children.push(pre);
    if (uc.mainScenario.length) {
      children.push(p('Основной сценарий:'));
      for (const s of uc.mainScenario) children.push(step(noDot(s)));
    }
    const post = labelled('Постусловие', uc.postcondition);
    if (post) children.push(post);
    for (const a of uc.alternatives) {
      children.push(p(`Альтернативный сценарий (${a.condition || 'условие не указано'}): ${noDot(a.text)}.`));
    }
    if (uc.inputFields.length || uc.outputFields.length) {
      children.push(
        p(
          `Данные: входные — ${uc.inputFields.join(', ') || 'не указаны'}; ` +
            `выходные — ${uc.outputFields.join(', ') || 'не указаны'}.`,
        ),
      );
    }
    for (const fig of uc.figures) {
      figureNo += 1;
      children.push(...figure(fig, figureNo, `Окно «${uc.title}»`));
    }
  }

  // ---- окна и карта переходов
  if (input.windows.length) {
    const wNo = n + 1;
    children.push(new Paragraph({ style: 'Heading2', children: [new TextRun(`1.${wNo} Окна и карта переходов`)] }));
    for (const w of input.windows) {
      children.push(p(`Окно «${w.name}»${w.useCases.length ? ` — прецеденты: ${w.useCases.join('; ')}` : ''}.`));
      if (w.figure) {
        figureNo += 1;
        children.push(...figure(w.figure, figureNo, `Окно «${w.name}»`));
      }
    }
    if (input.transitions.length) {
      children.push(p('Переходы между окнами:'));
      for (const t of input.transitions) {
        children.push(
          dash(
            `${t.from} → ${t.to}: действие «${t.action}»` +
              (t.condition ? ` (условие: ${t.condition})` : '') +
              (t.useCaseCode ? `, прецедент ${t.useCaseCode}` : ''),
          ),
        );
      }
    }
  }

  // ---- модель данных
  if (input.entities.length) {
    const eNo = n + (input.windows.length ? 2 : 1);
    children.push(new Paragraph({ style: 'Heading2', children: [new TextRun(`1.${eNo} Модель данных`)] }));
    children.push(
      p(
        `Модель данных включает ${input.entities.length} сущностей. Для каждой сущности приведены поля, типы и ограничения.`,
      ),
    );
    for (const e of input.entities) {
      children.push(p(`Сущность «${e.name}»${e.description ? `: ${e.description}` : ''}.`));
      if (e.fields.length) {
        children.push(fieldsTable(e.fields));
        children.push(empty(120));
      }
    }
  }

  const footer = new Footer({
    children: [
      new Paragraph({
        style: 'Footer1',
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ children: [PageNumber.CURRENT] })],
      }),
    ],
  });

  const doc = new Document({
    creator: 'Archy',
    title: `Техническое задание: ${input.projectName}`,
    description: input.description ?? undefined,
    features: { updateFields: true },
    styles: { paragraphStyles: PARAGRAPH_STYLES },
    numbering: NUMBERING,
    sections: [
      {
        properties: {
          page: {
            size: { width: PAGE.width, height: PAGE.height },
            margin: PAGE.margin,
          },
          titlePage: true,
        },
        footers: { default: footer, first: new Footer({ children: [new Paragraph({})] }) },
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
