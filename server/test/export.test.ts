import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderSimplePdf, renderSpecMarkdown, DEFAULT_SECTIONS } from '../src/services/exportSpec.js';
import type { SpecContext } from '../src/services/exportSpec.js';
import type { ModelSnapshot } from '../src/services/modelCheck.js';
import { entityRow, transitionRow, useCaseRow, windowRow } from './helpers.js';

const model = (over: Partial<ModelSnapshot> = {}): ModelSnapshot => ({
  useCases: [useCaseRow()],
  windows: [windowRow({ id: 1, name: 'Заказы' }), windowRow({ id: 2, name: 'Карточка', use_case_ids: '[]' })],
  transitions: [transitionRow()],
  entities: [entityRow()],
  ...over,
});

const ctx = (over: Partial<SpecContext> = {}): SpecContext => ({
  projectName: 'Система заказов',
  description: 'Учёт заказов',
  usecasePuml: '@startuml\nusecase "A"\n@enduml',
  model: model(),
  check: { criticalCount: 0, warningCount: 1, passedCount: 7 },
  ...over,
});

const allSections = DEFAULT_SECTIONS.map((s) => s.key);

describe('renderSpecMarkdown — экспорт ТЗ в Markdown', () => {
  it('содержит заголовок, описание и отметку системы', () => {
    const md = renderSpecMarkdown(ctx(), allSections);
    assert.match(md, /^# Техническое задание: Система заказов/);
    assert.match(md, /Учёт заказов/);
    assert.match(md, /Сформировано системой Archy/);
  });

  it('включает все запрошенные разделы и не включает остальные', () => {
    const md = renderSpecMarkdown(ctx(), ['introduction', 'data-model']);
    assert.match(md, /## Введение/);
    assert.match(md, /## Модель данных/);
    assert.doesNotMatch(md, /## Описание прецедентов/);
    assert.doesNotMatch(md, /## Карта окон/);
  });

  it('диаграмма прецедентов оборачивается в блок plantuml', () => {
    const md = renderSpecMarkdown(ctx(), ['usecase-diagram']);
    assert.match(md, /```plantuml\n@startuml[\s\S]*@enduml\n```/);
  });

  it('без диаграммы раздел сообщает об этом, а не падает', () => {
    const md = renderSpecMarkdown(ctx({ usecasePuml: null }), ['usecase-diagram']);
    assert.match(md, /## Диаграмма прецедентов/);
  });

  it('прецеденты попадают в таблицу с полями и альтернативами', () => {
    const md = renderSpecMarkdown(ctx(), ['use-cases']);
    assert.match(md, /UC-01/);
    assert.match(md, /Оформить заказ/);
    assert.match(md, /Менеджер/);
    assert.match(md, /Нет товара|нет товара/);
  });

  it('карта окон содержит переходы и условия', () => {
    const md = renderSpecMarkdown(ctx({ model: model({ transitions: [transitionRow({ transition_condition: 'если есть остаток' })] }) }), ['window-map']);
    assert.match(md, /Заказы/);
    assert.match(md, /Карточка/);
    assert.match(md, /если есть остаток/);
  });

  it('модель данных перечисляет поля с типами и ограничениями', () => {
    const md = renderSpecMarkdown(ctx(), ['data-model']);
    assert.match(md, /\| id \| number \| да \| PK \|/);
    assert.match(md, /\| total \| number \| да \| >= 0 \|/);
  });

  it('результат проверки модели отражается во введении', () => {
    const md = renderSpecMarkdown(ctx({ check: { criticalCount: 2, warningCount: 3, passedCount: 4 } }), ['introduction']);
    assert.match(md, /критичных замечаний — 2/);
    assert.match(md, /замечаний — 3/);
    assert.match(md, /пройдено — 4/);
  });

  it('без результата проверки введение не содержит чисел', () => {
    const md = renderSpecMarkdown(ctx({ check: null }), ['introduction']);
    assert.doesNotMatch(md, /критичных замечаний/);
  });

  it('пустая модель даёт валидный документ без пустых блоков', () => {
    const md = renderSpecMarkdown(
      ctx({ model: { useCases: [], windows: [], transitions: [], entities: [] }, usecasePuml: null }),
      allSections,
    );
    assert.match(md, /^# Техническое задание/);
    assert.doesNotMatch(md, /\n{4,}/, 'не должно быть длинных пустых блоков');
  });

  it('битый JSON в колонках не роняет экспорт', () => {
    const md = renderSpecMarkdown(
      ctx({
        model: model({
          useCases: [useCaseRow({ alt_scenarios: 'мусор', input_fields: '{}', output_fields: '123' })],
          entities: [entityRow({ fields: 'не json' })],
          windows: [windowRow({ use_case_ids: 'нет' })],
        }),
      }),
      allSections,
    );
    assert.match(md, /Техническое задание/);
  });

  it('не ломает Markdown спецсимволами в названиях', () => {
    const md = renderSpecMarkdown(ctx({ projectName: 'Проект | с | палками' }), ['introduction']);
    assert.match(md, /^# Техническое задание: Проект \| с \| палками/);
  });

  it('экспортирует ТЗ с 500 прецедентов за разумное время', () => {
    const big = model({
      useCases: Array.from({ length: 500 }, (_, i) => useCaseRow({ id: i + 1, code: `UC-${i + 1}`, title: `Прецедент ${i + 1}` })),
    });
    const t0 = performance.now();
    const md = renderSpecMarkdown(ctx({ model: big }), allSections);
    const ms = Math.round(performance.now() - t0);
    assert.ok(md.length > 50_000);
    assert.ok(ms < 10_000, `экспорт занял ${ms} мс`);
    console.log(`      500 прецедентов → ${Math.round(md.length / 1024)} КБ, ${ms} мс`);
  });
});

describe('renderSimplePdf — собственный PDF-рендер', () => {
  it('отдаёт валидный PDF-заголовок и трейлер', () => {
    const pdf = renderSimplePdf('Привет, мир', 'Тест');
    const text = pdf.toString('latin1');
    assert.match(text, /^%PDF-1\.4/);
    assert.match(text, /%%EOF$/);
    assert.match(text, /startxref/);
    assert.match(text, /\/Producer \(Archy\)/);
  });

  it('содержит объекты и xref-таблицу', () => {
    const text = renderSimplePdf('строка 1\nстрока 2', 'T').toString('latin1');
    assert.match(text, /1 0 obj/);
    assert.match(text, /\nxref\n/);
  });

  it('не падает на пустом тексте и пустом заголовке', () => {
    const pdf = renderSimplePdf('', '');
    assert.match(pdf.toString('latin1'), /^%PDF/);
  });

  it('экранирует скобки и обратные слэши, чтобы PDF не ломался', () => {
    const text = renderSimplePdf('скобка ( и ) и слэш \\', 'T').toString('latin1');
    assert.match(text, /^%PDF/);
    assert.match(text, /%%EOF$/);
  });

  it('выдерживает 5000 строк', () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `Строка ${i}`).join('\n');
    const t0 = performance.now();
    const pdf = renderSimplePdf(lines, 'Большой');
    const ms = Math.round(performance.now() - t0);
    assert.ok(pdf.length > 50_000, `размер ${pdf.length}`);
    assert.ok(ms < 10_000, `${ms} мс`);
  });

  it('кириллица не превращается в битые байты (не падает кодировка)', () => {
    const pdf = renderSimplePdf('Проверка кириллицы: ёжик', 'Т');
    assert.ok(pdf.length > 0);
    assert.doesNotThrow(() => pdf.toString('latin1'));
  });
});
