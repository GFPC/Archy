import { json } from '../db.js';
import type { AltScenario, EntityField } from '../types.js';
import type { ModelSnapshot } from './modelCheck.js';

export interface SpecContext {
  projectName: string;
  description: string | null;
  usecasePuml: string | null;
  model: ModelSnapshot;
  check: { criticalCount: number; warningCount: number; passedCount: number } | null;
}

const SECTION_KEYS = ['introduction', 'usecase-diagram', 'use-cases', 'window-map', 'data-model'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const DEFAULT_SECTIONS: { key: SectionKey; title: string }[] = [
  { key: 'introduction', title: 'Введение' },
  { key: 'usecase-diagram', title: 'Диаграмма прецедентов' },
  { key: 'use-cases', title: 'Описание прецедентов' },
  { key: 'window-map', title: 'Карта окон и переходов' },
  { key: 'data-model', title: 'Модель данных' },
];

/** Собирает Markdown-документ ТЗ из модели проекта (п. 1.14). */
export function renderSpecMarkdown(ctx: SpecContext, sections: SectionKey[]): string {
  const parts: string[] = [];
  parts.push(`# Техническое задание: ${ctx.projectName}`);
  parts.push('');
  if (ctx.description) {
    parts.push(ctx.description);
    parts.push('');
  }
  parts.push(`_Сформировано системой Archy: ${new Date().toLocaleString('ru-RU')}_`);
  parts.push('');

  for (const key of sections) {
    if (key === 'introduction') {
      parts.push('## Введение');
      parts.push('');
      parts.push(
        'Система описывается моделью ТЗ: прецедентами, макетами окон, картой переходов между окнами и моделью данных. ' +
          'Модель ТЗ используется для генерации каркаса проекта, верификации кода и обратного проектирования.',
      );
      if (ctx.check) {
        parts.push('');
        parts.push(
          `Результат последней проверки полноты модели: критичных замечаний — ${ctx.check.criticalCount}, ` +
            `замечаний — ${ctx.check.warningCount}, пройдено — ${ctx.check.passedCount}.`,
        );
      }
      parts.push('');
    }

    if (key === 'usecase-diagram') {
      parts.push('## Диаграмма прецедентов');
      parts.push('');
      if (ctx.usecasePuml) {
        parts.push('```plantuml');
        parts.push(ctx.usecasePuml);
        parts.push('```');
      } else {
        parts.push('_Диаграмма не загружена._');
      }
      parts.push('');
    }

    if (key === 'use-cases') {
      parts.push('## Описание прецедентов');
      parts.push('');
      for (const uc of ctx.model.useCases) {
        const alt = json<AltScenario[]>(uc.alt_scenarios, []);
        const input = json<string[]>(uc.input_fields, []);
        const output = json<string[]>(uc.output_fields, []);
        parts.push(`### ${uc.code} ${uc.title}`);
        parts.push('');
        parts.push(`**Актор:** ${uc.actor}`);
        parts.push('');
        if (uc.preconditions) {
          parts.push(`**Предусловия:** ${uc.preconditions}`);
          parts.push('');
        }
        if (uc.main_scenario) {
          parts.push('**Основной сценарий:**');
          let n = 0;
          for (const step of uc.main_scenario.split(/\r?\n/).filter((s) => s.trim())) {
            n += 1;
            // в модели шаги могут уже содержать собственную нумерацию
            const text = step.trim().replace(/^\d+[.)]\s*/, '');
            parts.push(`${n}. ${text}`);
          }
          parts.push('');
        }
        if (alt.length) {
          parts.push('**Альтернативные сценарии:**');
          for (const a of alt) parts.push(`- _${a.condition || 'Условие не указано'}:_ ${a.text}`);
          parts.push('');
        }
        if (uc.postcondition) {
          parts.push(`**Постусловие:** ${uc.postcondition}`);
          parts.push('');
        }
        if (input.length || output.length) {
          parts.push(
            `**Данные:** входные — ${input.join(', ') || 'не указаны'}; выходные — ${output.join(', ') || 'не указаны'}.`,
          );
          parts.push('');
        }
      }
    }

    if (key === 'window-map') {
      parts.push('## Карта окон и переходов');
      parts.push('');
      parts.push('### Окна');
      parts.push('');
      for (const w of ctx.model.windows) {
        const ucIds = json<number[]>(w.use_case_ids, []);
        const linked = ctx.model.useCases
          .filter((uc) => ucIds.includes(Number(uc.id)))
          .map((uc) => `${uc.code} ${uc.title}`)
          .join('; ');
        parts.push(`- **${w.name}**${linked ? ` — прецеденты: ${linked}` : ''}`);
      }
      parts.push('');
      parts.push('### Переходы');
      parts.push('');
      for (const t of ctx.model.transitions) {
        const uc = t.use_case_id
          ? ctx.model.useCases.find((u) => Number(u.id) === Number(t.use_case_id))
          : null;
        parts.push(
          `- ${t.from_name} → ${t.to_name}: действие «${t.action}»` +
            (t.transition_condition ? ` (условие: ${t.transition_condition})` : '') +
            (uc ? `, прецедент ${uc.code}` : ''),
        );
      }
      parts.push('');
    }

    if (key === 'data-model') {
      parts.push('## Модель данных');
      parts.push('');
      for (const e of ctx.model.entities) {
        parts.push(`### ${e.name}`);
        if (e.description) parts.push(`_${e.description}_`);
        parts.push('');
        parts.push('| Поле | Тип | Обязательное | Ограничения |');
        parts.push('|---|---|---|---|');
        for (const f of json<EntityField[]>(e.fields, [])) {
          parts.push(`| ${f.name} | ${f.type} | ${f.required ? 'да' : 'нет'} | ${f.constraints || '—'} |`);
        }
        parts.push('');
      }
    }
  }

  return parts.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Простой PDF-рендер текста (без внешних зависимостей): достаточно для выгрузки ТЗ. */
export function renderSimplePdf(text: string, title: string): Buffer {
  const clean = (s: string) =>
    s
      .replace(/[^\x20-\x7E]/g, '?') // ASCII для устойчивого PDF без встроенных шрифтов
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');

  const lines = text.split(/\r?\n/);
  const pages: string[] = [];
  let current: string[] = [];
  const maxLines = 46;

  for (const line of lines) {
    if (current.length >= maxLines) {
      pages.push(current.join('\n'));
      current = [];
    }
    current.push(line.slice(0, 110));
  }
  if (current.length) pages.push(current.join('\n'));

  const objects: string[] = [];
  const add = (s: string) => {
    objects.push(s);
    return objects.length; // номер объекта
  };

  const pageIds: number[] = [];
  let contentIds: number[] = [];

  // 1: catalog, 2: pages, 3: font
  add(`<< /Type /Catalog /Pages 2 0 R >>`);
  add(`<< /Type /Pages /Kids [] /Count 0 >>`); // placeholder, заполним позже
  add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);

  for (const pageText of pages) {
    const contentId = add(
      `<< /Length ${Buffer.byteLength(pageText, 'utf8')} >>\nstream\n${pageText}\nendstream`,
    );
    contentIds.push(contentId);
    const pageId = add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  // переписываем объект страниц (номер 2)
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  // превращаем текстовые «contents» в настоящие PDF-операторы
  const realObjects: string[] = [];
  let objIndex = 0;
  const remap = new Map<number, number>();
  for (let i = 0; i < objects.length; i += 1) {
    objIndex += 1;
    remap.set(i + 1, objIndex);
    realObjects.push(objects[i]!);
  }

  // Рендерим содержимое: для каждого contents-объекта заменяем stream на BT/ET
  const out: Buffer[] = [];
  out.push(Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1'));

  const offsets: number[] = [0];
  const total = realObjects.length;
  for (let i = 0; i < total; i += 1) {
    offsets[i + 1] = Buffer.concat(out).length;
    const n = i + 1;
    let body = realObjects[i]!;
    if (/^<< \/Length \d+ >>\nstream\n/.test(body)) {
      const streamText = body.replace(/^<< \/Length \d+ >>\nstream\n/, '').replace(/\nendstream$/, '');
      const ops = [
        'BT',
        '/F1 10 Tf',
        '50 800 Td',
        '14 TL',
        ...streamText.split(/\r?\n/).map((l) => `(${clean(l)}) Tj T*`),
        'ET',
      ].join('\n');
      body = `<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}\nendstream`;
    }
    out.push(Buffer.from(`${n} 0 obj\n${body}\nendobj\n`, 'latin1'));
  }

  const xrefPos = Buffer.concat(out).length;
  const xref = ['xref', `0 ${total + 1}`, '0000000000 65535 f '];
  for (let i = 1; i <= total; i += 1) xref.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  const trailer = `trailer\n<< /Size ${total + 1} /Root 1 0 R /Info << /Title (${clean(title)}) /Producer (Archy) >> >>\nstartxref\n${xrefPos}\n%%EOF`;
  out.push(Buffer.from(xref.join('\n') + '\n' + trailer, 'latin1'));

  return Buffer.concat(out);
}
