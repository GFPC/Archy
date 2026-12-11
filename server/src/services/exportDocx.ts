import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { json } from '../db.js';
import type { AltScenario, EntityField } from '../types.js';
import type { SpecContext, SectionKey } from './exportSpec.js';

function para(text: string, opts: { bold?: boolean; size?: number; heading?: (typeof HeadingLevel)[keyof typeof HeadingLevel] } = {}) {
  return new Paragraph({
    heading: opts.heading,
    spacing: { after: 120 },
    children: [new TextRun({ text, bold: opts.bold, size: opts.size ?? 22 })],
  });
}

function bullets(lines: string[]): Paragraph[] {
  return lines.map(
    (l) =>
      new Paragraph({
        bullet: { level: 0 },
        spacing: { after: 60 },
        children: [new TextRun({ text: l, size: 22 })],
      }),
  );
}

/** Документ Word с разделами ТЗ (п. 1.14). */
export async function buildSpecDocx(ctx: SpecContext, sections: SectionKey[]): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [];

  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
      children: [new TextRun({ text: `Техническое задание: ${ctx.projectName}`, bold: true, size: 36 })],
    }),
  );
  if (ctx.description) children.push(para(ctx.description));
  children.push(para(`Сформировано системой Archy: ${new Date().toLocaleString('ru-RU')}`, { size: 18 }));

  for (const key of sections) {
    if (key === 'introduction') {
      children.push(para('Введение', { heading: HeadingLevel.HEADING_1, bold: true, size: 28 }));
      children.push(
        para(
          'Система описывается моделью ТЗ: прецедентами, макетами окон, картой переходов между окнами и моделью данных. ' +
            'Модель ТЗ используется для генерации каркаса проекта, верификации кода и обратного проектирования.',
        ),
      );
      if (ctx.check) {
        children.push(
          para(
            `Результат последней проверки полноты модели: критичных замечаний — ${ctx.check.criticalCount}, замечаний — ${ctx.check.warningCount}, пройдено — ${ctx.check.passedCount}.`,
          ),
        );
      }
    }

    if (key === 'usecase-diagram') {
      children.push(para('Диаграмма прецедентов', { heading: HeadingLevel.HEADING_1, bold: true, size: 28 }));
      if (ctx.usecasePuml) {
        children.push(para('Текст диаграммы PlantUML:', { bold: true }));
        children.push(
          new Paragraph({
            spacing: { after: 120 },
            children: [new TextRun({ text: ctx.usecasePuml, font: 'Consolas', size: 16 })],
          }),
        );
      } else {
        children.push(para('Диаграмма не загружена.'));
      }
    }

    if (key === 'use-cases') {
      children.push(para('Описание прецедентов', { heading: HeadingLevel.HEADING_1, bold: true, size: 28 }));
      for (const uc of ctx.model.useCases) {
        const alt = json<AltScenario[]>(uc.alt_scenarios, []);
        const input = json<string[]>(uc.input_fields, []);
        const output = json<string[]>(uc.output_fields, []);
        children.push(para(`${uc.code} ${uc.title}`, { heading: HeadingLevel.HEADING_2, bold: true, size: 24 }));
        children.push(para(`Актор: ${uc.actor}`));
        if (uc.preconditions) children.push(para(`Предусловия: ${uc.preconditions}`));
        if (uc.main_scenario) {
          children.push(para('Основной сценарий:', { bold: true }));
          children.push(...bullets(uc.main_scenario.split(/\r?\n/).filter((s) => s.trim())));
        }
        if (alt.length) {
          children.push(para('Альтернативные сценарии:', { bold: true }));
          children.push(...bullets(alt.map((a) => `${a.condition || 'Условие не указано'}: ${a.text}`)));
        }
        if (uc.postcondition) children.push(para(`Постусловие: ${uc.postcondition}`));
        if (input.length || output.length) {
          children.push(
            para(`Данные: входные — ${input.join(', ') || 'не указаны'}; выходные — ${output.join(', ') || 'не указаны'}.`),
          );
        }
      }
    }

    if (key === 'window-map') {
      children.push(para('Карта окон и переходов', { heading: HeadingLevel.HEADING_1, bold: true, size: 28 }));
      children.push(para('Окна', { bold: true }));
      children.push(
        ...bullets(
          ctx.model.windows.map((w) => {
            const ucIds = json<number[]>(w.use_case_ids, []);
            const linked = ctx.model.useCases
              .filter((uc) => ucIds.includes(Number(uc.id)))
              .map((uc) => `${uc.code} ${uc.title}`)
              .join('; ');
            return `${w.name}${linked ? ` — прецеденты: ${linked}` : ''}`;
          }),
        ),
      );
      children.push(para('Переходы', { bold: true }));
      children.push(
        ...bullets(
          ctx.model.transitions.map((t) => {
            const uc = t.use_case_id
              ? ctx.model.useCases.find((u) => Number(u.id) === Number(t.use_case_id))
              : null;
            return `${t.from_name} → ${t.to_name}: действие «${t.action}»` +
              (t.transition_condition ? ` (условие: ${t.transition_condition})` : '') +
              (uc ? `, прецедент ${uc.code}` : '');
          }),
        ),
      );
    }

    if (key === 'data-model') {
      children.push(para('Модель данных', { heading: HeadingLevel.HEADING_1, bold: true, size: 28 }));
      for (const e of ctx.model.entities) {
        children.push(para(e.name, { heading: HeadingLevel.HEADING_2, bold: true, size: 24 }));
        if (e.description) children.push(para(e.description));
        const rows = json<EntityField[]>(e.fields, []);
        if (rows.length) {
          children.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: [
                new TableRow({
                  children: ['Поле', 'Тип', 'Обязательное', 'Ограничения'].map(
                    (h) =>
                      new TableCell({
                        children: [new Paragraph({ children: [new TextRun({ text: h, bold: true, size: 20 })] })],
                      }),
                  ),
                }),
                ...rows.map(
                  (f) =>
                    new TableRow({
                      children: [
                        f.name,
                        f.type,
                        f.required ? 'да' : 'нет',
                        f.constraints || '—',
                      ].map(
                        (c) =>
                          new TableCell({
                            children: [new Paragraph({ children: [new TextRun({ text: c, size: 20 })] })],
                          }),
                      ),
                    }),
                ),
              ],
            }),
          );
        }
      }
    }
  }

  const doc = new Document({
    creator: 'Archy',
    title: `Техническое задание: ${ctx.projectName}`,
    sections: [{ properties: {}, children }],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
