/**
 * Оформление документа ТЗ по ГОСТ 7.32 (эталон — docs/doc.docx).
 *
 * Параметры сняты с эталонного документа:
 *  - A4 210×297 мм, поля: левое 30 мм, правое 10 мм, верхнее и нижнее 20 мм;
 *  - основной шрифт Times New Roman 14 пт, межстрочный 1,0 (240), абзац 1,25 см,
 *    выравнивание по ширине, интервал после абзаца 0;
 *  - Heading 1 — полужирный, 14 пт, по центру, интервалы 14 пт до и после;
 *  - Heading 2 — полужирный, 13 пт, по ширине, интервалы 12 пт до и после;
 *  - подпись рисунка — 12 пт, по центру, 3 пт до;
 *  - шаги сценария — нумерация «1)», отступ 1,07 см с висячей строкой 0,36 см;
 *  - маркированные списки — «–», отступ 0,72 см;
 *  - титульный лист без номера страницы, номер — по центру нижнего колонтитула.
 */
import { AlignmentType, LevelFormat } from 'docx';

/** Размеры в twip (1 см = 567 twip). */
export const cm = (value: number) => Math.round(value * 567);

export const PAGE = {
  width: cm(21),
  height: cm(29.7),
  margin: { top: cm(2), right: cm(1), bottom: cm(2), left: cm(3), header: cm(1.27), footer: cm(1.27) },
};

/** Полуторный/одинарный интервал в twip: 240 = одинарный, 360 = полуторный. */
export const LINE = 240;

export const FONT = 'Times New Roman';
export const SIZE = { body: 28, caption: 24, small: 24, title: 32, heading2: 26 };

/** Стили абзацев, повторяющие эталон. */
export const PARAGRAPH_STYLES = [
  {
    id: 'Normal',
    name: 'Normal',
    run: { font: FONT, size: SIZE.body, color: '000000' },
    paragraph: { spacing: { after: 40, line: LINE, lineRule: 'auto' as const }, alignment: AlignmentType.JUSTIFIED },
  },
  {
    id: 'Text1',
    name: 'Text1',
    basedOn: 'Normal',
    next: 'Text1',
    quickFormat: true,
    run: { font: FONT, size: SIZE.body },
    paragraph: {
      spacing: { after: 0, line: LINE, lineRule: 'auto' as const },
      indent: { firstLine: cm(1.25) },
      alignment: AlignmentType.JUSTIFIED,
    },
  },
  {
    id: 'Caption1',
    name: 'Caption1',
    basedOn: 'Normal',
    next: 'Normal',
    quickFormat: true,
    run: { font: FONT, size: SIZE.caption },
    paragraph: { spacing: { before: 60, after: 0, line: LINE, lineRule: 'auto' as const }, alignment: AlignmentType.CENTER },
  },
  {
    id: 'Heading1',
    name: 'Heading1',
    basedOn: 'Normal',
    next: 'Text1',
    quickFormat: true,
    run: { font: FONT, size: SIZE.body, bold: true, color: '000000' },
    paragraph: {
      spacing: { before: 280, after: 280, line: LINE, lineRule: 'auto' as const },
      alignment: AlignmentType.CENTER,
      outlineLevel: 0,
      keepNext: true,
      keepLines: true,
    },
  },
  {
    id: 'Heading2',
    name: 'Heading2',
    basedOn: 'Normal',
    next: 'Text1',
    quickFormat: true,
    run: { font: FONT, size: SIZE.heading2, bold: true, color: '000000' },
    paragraph: {
      spacing: { before: 240, after: 240, line: LINE, lineRule: 'auto' as const },
      alignment: AlignmentType.JUSTIFIED,
      outlineLevel: 1,
      keepNext: true,
      keepLines: true,
    },
  },
  {
    id: 'Title0',
    name: 'Title0',
    basedOn: 'Normal',
    next: 'Normal',
    run: { font: FONT, size: SIZE.body },
    paragraph: { spacing: { after: 0, line: LINE, lineRule: 'auto' as const }, alignment: AlignmentType.CENTER },
  },
  {
    id: 'Footer1',
    name: 'Footer1',
    run: { font: FONT, size: SIZE.small },
    paragraph: { spacing: { before: 0, after: 0 }, alignment: AlignmentType.CENTER },
  },
];

/** Нумерация: шаги сценария «1)» и маркированный список «–». */
export const NUMBERING = {
  config: [
    {
      reference: 'steps',
      levels: [
        {
          level: 0,
          format: LevelFormat.DECIMAL,
          text: '%1)',
          alignment: AlignmentType.START,
          style: { paragraph: { indent: { left: cm(1.9), hanging: cm(0.64) } } },
        },
      ],
    },
    {
      reference: 'dashes',
      levels: [
        {
          level: 0,
          format: LevelFormat.BULLET,
          text: '–',
          alignment: AlignmentType.START,
          style: { paragraph: { indent: { left: cm(1.27), hanging: cm(0.64) } } },
        },
      ],
    },
    {
      reference: 'figures',
      levels: [
        {
          level: 0,
          format: LevelFormat.DECIMAL,
          text: '%1',
          alignment: AlignmentType.START,
          style: { paragraph: { indent: { left: 0, hanging: 0 } } },
        },
      ],
    },
  ],
};

/** Метка «Рисунок N — Название». */
export const figureCaption = (n: number, title: string) => `Рисунок ${n} — ${title}`;
