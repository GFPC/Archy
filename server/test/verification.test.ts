import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeCode } from '../src/services/codeAnalysis.js';
import {
  collectModelElements,
  suggestPairs,
  evaluatePairs,
  complianceIndex,
} from '../src/services/verification.js';
import type { ModelSnapshot } from '../src/services/modelCheck.js';
import { entityRow, file, transitionRow, useCaseRow, windowRow } from './helpers.js';

const snapshot = (over: Partial<ModelSnapshot> = {}): ModelSnapshot => ({
  useCases: [useCaseRow()],
  windows: [windowRow({ id: 1, name: 'Заказы' }), windowRow({ id: 2, name: 'Карточка заказа', use_case_ids: '[]' })],
  transitions: [transitionRow()],
  entities: [entityRow()],
  ...over,
});

describe('collectModelElements — сбор требований из модели', () => {
  it('собирает прецеденты, окна, переходы и сущности', () => {
    const els = collectModelElements(snapshot());
    const kinds = els.map((e) => e.kind);
    assert.equal(kinds.filter((k) => k === 'USE_CASE').length, 1);
    assert.equal(kinds.filter((k) => k === 'WINDOW').length, 2);
    assert.equal(kinds.filter((k) => k === 'TRANSITION').length, 1);
    assert.equal(kinds.filter((k) => k === 'ENTITY').length, 1);
  });

  it('формирует заголовок прецедента как «код + название» и наполняет поля', () => {
    const uc = collectModelElements(snapshot()).find((e) => e.kind === 'USE_CASE')!;
    assert.equal(uc.title, 'UC-01 Оформить заказ');
    assert.deepEqual(uc.fields, ['Order.total', 'Order.id']);
    assert.ok(uc.keywords.length > 0);
    assert.match(uc.requirement, /Клиент авторизован/);
  });

  it('переход получает маршрут целевого окна и текст условия', () => {
    const t = collectModelElements(snapshot({ transitions: [transitionRow({ transition_condition: 'если есть остаток' })] })).find(
      (e) => e.kind === 'TRANSITION',
    )!;
    assert.deepEqual(t.routes, ['/Карточка заказа']);
    assert.match(t.requirement, /если есть остаток/);
  });

  it('не падает на пустой модели', () => {
    assert.deepEqual(collectModelElements(snapshot({ useCases: [], windows: [], transitions: [], entities: [] })), []);
  });

  it('переживает битый JSON в полях (alt_scenarios, fields)', () => {
    const els = collectModelElements(
      snapshot({
        useCases: [useCaseRow({ input_fields: 'не json', output_fields: '{"a":1}' })],
        entities: [entityRow({ fields: '<<мусор>>' })],
        windows: [windowRow({ use_case_ids: null })],
      }),
    );
    assert.ok(els.length >= 3);
    assert.deepEqual(els.find((e) => e.kind === 'USE_CASE')!.fields, []);
  });

  it('понимает JSON-строку и уже распарсенный массив', () => {
    const a = collectModelElements(snapshot({ entities: [entityRow({ fields: JSON.stringify([{ name: 'x' }]) })] }));
    const b = collectModelElements(snapshot({ entities: [entityRow({ fields: [{ name: 'x' }] })] }));
    assert.deepEqual(a.find((e) => e.kind === 'ENTITY')!.fields, ['x']);
    assert.deepEqual(b.find((e) => e.kind === 'ENTITY')!.fields, ['x']);
  });

  it('масштабируется на 500 прецедентов', () => {
    const many = Array.from({ length: 500 }, (_, i) => useCaseRow({ id: i + 1, code: `UC-${i + 1}`, title: `Прецедент ${i + 1}` }));
    const t0 = performance.now();
    const els = collectModelElements(snapshot({ useCases: many }));
    const ms = Math.round(performance.now() - t0);
    assert.equal(els.filter((e) => e.kind === 'USE_CASE').length, 500);
    assert.ok(ms < 5000, `${ms} мс`);
  });
});

describe('suggestPairs — сопоставление модели с кодом', () => {
  const code = analyzeCode([
    file(
      'backend/src/use-cases/uc-01-create-order.ts',
      [
        'export class CreateOrderUseCase {',
        '  async run(total: number) {',
        '    if (total < 0) throw new Error("bad total");',
        '    return { id: 1, total };',
        '  }',
        '}',
      ].join('\n'),
    ),
    file('backend/src/domain/order.ts', ['export interface Order {', '  id: number;', '  total: number;', '}'].join('\n')),
    file('web/src/pages/Orders.tsx', 'export default function Orders() { return (<div />); }'),
    file('web/src/pages/OrderCard.tsx', 'export default function OrderCard() { return (<div />); }'),
  ]);

  it('для каждого элемента модели даёт кандидатов со score и статусом', () => {
    const els = collectModelElements(snapshot());
    const pairs = suggestPairs(els, code);
    assert.equal(pairs.length, els.length);
    for (const p of pairs) {
      assert.ok(['SUGGESTED', 'CONFIRMED', 'NOT_FOUND'].includes(p.status));
      assert.ok(p.score >= 0);
      assert.ok(Array.isArray(p.candidates));
    }
  });

  it('находит сущность Order по имени модели и совпадению полей', () => {
    const els = collectModelElements(snapshot()).filter((e) => e.kind === 'ENTITY');
    const [pair] = suggestPairs(els, code);
    assert.ok(pair!.candidates.length > 0, 'кандидаты должны быть');
    assert.match(pair!.candidates[0]!.codeRef, /order/i);
  });

  it('кириллическое название прецедента сопоставляется через транслит', () => {
    const els = collectModelElements(snapshot({ useCases: [useCaseRow({ title: 'Создать заказ', code: 'UC-07' })] })).filter(
      (e) => e.kind === 'USE_CASE',
    );
    const [pair] = suggestPairs(els, code);
    assert.ok(pair!.candidates.some((c) => /create-order/i.test(c.codeRef)), `кандидаты: ${JSON.stringify(pair!.candidates)}`);
  });

  it('на пустом коде возвращает NOT_FOUND без падения', () => {
    const empty = analyzeCode([]);
    const pairs = suggestPairs(collectModelElements(snapshot()), empty);
    assert.ok(pairs.every((p) => p.status === 'NOT_FOUND' && p.codeRef === null));
  });

  it('кандидаты отсортированы по убыванию score и ограничены', () => {
    const pairs = suggestPairs(collectModelElements(snapshot()), code);
    for (const p of pairs) {
      const scores = p.candidates.map((c) => c.score);
      assert.deepEqual(scores, [...scores].sort((a, b) => b - a), 'кандидаты должны быть отсортированы');
      assert.ok(p.candidates.length <= 5, `кандидатов ${p.candidates.length}`);
    }
  });

  it('выдерживает 300 элементов модели × 300 файлов кода', () => {
    const manyUseCases = Array.from({ length: 300 }, (_, i) => useCaseRow({ id: i + 1, code: `UC-${i + 1}`, title: `Действие ${i + 1}` }));
    const manyFiles = Array.from({ length: 300 }, (_, i) =>
      file(`backend/src/use-cases/uc-${i}.ts`, `export class Action${i}UseCase {\n  run() { return { id: ${i} }; }\n}`),
    );
    const t0 = performance.now();
    const pairs = suggestPairs(collectModelElements(snapshot({ useCases: manyUseCases })), analyzeCode(manyFiles));
    const ms = Math.round(performance.now() - t0);
    assert.ok(pairs.length >= 300);
    assert.ok(ms < 20_000, `сопоставление заняло ${ms} мс`);
    console.log(`      300 элементов × 300 файлов → ${ms} мс`);
  });
});

describe('evaluatePairs — оценка соответствия', () => {
  const code = analyzeCode([
    file('backend/src/domain/order.ts', ['export interface Order {', '  id: number;', '  total: number;', '}'].join('\n')),
    file(
      'backend/src/use-cases/create-order.ts',
      [
        'export function createOrder() {',
        '  const status = "NEW";',
        '  return { status };',
        '}',
      ].join('\n'),
    ),
  ]);

  it('без связи элемент считается нереализованным', () => {
    const els = collectModelElements(snapshot());
    const res = evaluatePairs(els, [], code);
    assert.ok(res.every((r) => r.status === 'NOT_IMPLEMENTED' && r.compliancePercentage === 0));
  });

  it('связь NOT_FOUND или пустой code_ref даёт NOT_IMPLEMENTED', () => {
    const els = collectModelElements(snapshot()).filter((e) => e.kind === 'USE_CASE');
    const a = evaluatePairs(els, [{ element_kind: 'USE_CASE', element_id: 1, code_ref: 'x.ts', status: 'NOT_FOUND' }], code);
    const b = evaluatePairs(els, [{ element_kind: 'USE_CASE', element_id: 1, code_ref: null, status: 'CONFIRMED' }], code);
    assert.equal(a[0]!.status, 'NOT_IMPLEMENTED');
    assert.equal(b[0]!.status, 'NOT_IMPLEMENTED');
  });

  it('сущность: все поля найдены → MATCHED, часть → DISCREPANCY', () => {
    const els = collectModelElements(snapshot()).filter((e) => e.kind === 'ENTITY');
    const full = evaluatePairs(els, [{ element_kind: 'ENTITY', element_id: 1, code_ref: 'backend/src/domain/order.ts', status: 'CONFIRMED' }], code);
    assert.equal(full[0]!.status, 'MATCHED');
    assert.equal(full[0]!.compliancePercentage, 100);

    const partial = evaluatePairs(
      [{ ...els[0]!, fields: ['id', 'total', 'несуществующее'] }],
      [{ element_kind: 'ENTITY', element_id: 1, code_ref: 'backend/src/domain/order.ts', status: 'CONFIRMED' }],
      code,
    );
    assert.equal(partial[0]!.status, 'DISCREPANCY');
    assert.match(partial[0]!.discrepancyDetails, /несуществующее/);
  });

  it('сущность: snake_case поле засчитывается по camelCase в коде', () => {
    const codeCamel = analyzeCode([file('a.ts', 'export interface Order { createdAt: string; }')]);
    const res = evaluatePairs(
      [{ kind: 'ENTITY', id: 1, title: 'Order', requirement: '', keywords: [], routes: [], fields: ['created_at'] }],
      [{ element_kind: 'ENTITY', element_id: 1, code_ref: 'a.ts', status: 'CONFIRMED' }],
      codeCamel,
    );
    assert.equal(res[0]!.status, 'MATCHED');
  });

  it('прецедент: заглушка распознаётся как DISCREPANCY с 20%', () => {
    const stub = analyzeCode([file('a.ts', 'export function createOrder() {\n  throw new Error("не реализован");\n}')]);
    const res = evaluatePairs(
      [collectModelElements(snapshot()).find((e) => e.kind === 'USE_CASE')!],
      [{ element_kind: 'USE_CASE', element_id: 1, code_ref: 'a.ts:createOrder', status: 'CONFIRMED' }],
      stub,
    );
    assert.equal(res[0]!.status, 'DISCREPANCY');
    assert.equal(res[0]!.compliancePercentage, 20);
    assert.match(res[0]!.discrepancyDetails, /заглушк/i);
  });

  it('прецедент: реализованный метод с проверками → MATCHED', () => {
    const res = evaluatePairs(
      [collectModelElements(snapshot()).find((e) => e.kind === 'USE_CASE')!],
      [{ element_kind: 'USE_CASE', element_id: 1, code_ref: 'backend/src/use-cases/create-order.ts:createOrder', status: 'CONFIRMED' }],
      code,
    );
    assert.equal(res[0]!.status, 'MATCHED', res[0]!.discrepancyDetails);
  });

  it('окно: компонент с разметкой → MATCHED, пустой файл → NOT_IMPLEMENTED', () => {
    const win = collectModelElements(snapshot()).filter((e) => e.kind === 'WINDOW');
    const withComponent = analyzeCode([
      file('web/src/pages/Orders.tsx', 'export default function Orders() { return (<div />); }'),
    ]);
    const good = evaluatePairs(
      win,
      [{ element_kind: 'WINDOW', element_id: 1, code_ref: 'web/src/pages/Orders.tsx', status: 'CONFIRMED' }],
      withComponent,
    );
    assert.equal(good[0]!.status, 'MATCHED');

    const emptyCode = analyzeCode([file('empty.ts', '// ничего')]);
    const bad = evaluatePairs(win, [{ element_kind: 'WINDOW', element_id: 1, code_ref: 'empty.ts', status: 'CONFIRMED' }], emptyCode);
    assert.equal(bad[0]!.status, 'NOT_IMPLEMENTED');
  });

  it('переход: цель и источник найдены → MATCHED; нет файла цели → DISCREPANCY', () => {
    const tr = collectModelElements(snapshot()).filter((e) => e.kind === 'TRANSITION');
    const okCode = analyzeCode([
      file('web/src/pages/Orders.tsx', 'import OrderCard from "./OrderCard";\nexport default function Orders() { return <OrderCard />; }'),
      file('web/src/pages/OrderCard.tsx', 'export default function OrderCard() { return <div />; }'),
    ]);
    const ok = evaluatePairs(tr, [{ element_kind: 'TRANSITION', element_id: 1, code_ref: 'web/src/pages/Orders.tsx', status: 'CONFIRMED' }], okCode);
    assert.equal(ok[0]!.status, 'MATCHED', ok[0]!.discrepancyDetails);

    const partial = evaluatePairs(
      tr,
      [{ element_kind: 'TRANSITION', element_id: 1, code_ref: 'web/src/pages/Orders.tsx', status: 'CONFIRMED' }],
      analyzeCode([file('web/src/pages/Orders.tsx', 'export default function Orders() { return <div />; }')]),
    );
    assert.equal(partial[0]!.status, 'DISCREPANCY');
    assert.equal(partial[0]!.compliancePercentage, 50);
  });

  it('ссылка на несуществующий файл не ломает оценку', () => {
    const els = collectModelElements(snapshot());
    const res = evaluatePairs(els, [{ element_kind: 'ENTITY', element_id: 1, code_ref: 'нет-такого.ts', status: 'CONFIRMED' }], code);
    assert.equal(res.length, els.length);
    assert.equal(res[0]!.status, 'NOT_IMPLEMENTED');
  });

  it('code_ref с пробелами вокруг ":" разбирается', () => {
    const res = evaluatePairs(
      [{ kind: 'ENTITY', id: 1, title: 'Order', requirement: '', keywords: [], routes: [], fields: ['total'] }],
      [{ element_kind: 'ENTITY', element_id: 1, code_ref: ' backend/src/domain/order.ts : ', status: 'CONFIRMED' }],
      code,
    );
    assert.equal(res[0]!.status, 'MATCHED');
  });
});

describe('complianceIndex — индекс соответствия', () => {
  it('пустой список → 0', () => assert.equal(complianceIndex([]), 0));

  it('считает долю MATCHED с точностью до 0.01%', () => {
    const mk = (status: 'MATCHED' | 'DISCREPANCY' | 'NOT_IMPLEMENTED', id: number) => ({
      elementKind: 'USE_CASE' as const,
      elementId: id,
      elementTitle: `t${id}`,
      requirement: '',
      status,
      compliancePercentage: status === 'MATCHED' ? 100 : 0,
      codeRef: null,
      discrepancyDetails: '',
    });
    assert.equal(complianceIndex([mk('MATCHED', 1), mk('MATCHED', 2), mk('NOT_IMPLEMENTED', 3)]), 66.67);
    assert.equal(complianceIndex([mk('MATCHED', 1)]), 100);
    assert.equal(complianceIndex([mk('DISCREPANCY', 1)]), 0);
  });

  it('на 5000 элементах считает быстро', () => {
    const list = Array.from({ length: 5000 }, (_, i) => ({
      elementKind: 'USE_CASE' as const,
      elementId: i,
      elementTitle: '',
      requirement: '',
      status: (i % 2 === 0 ? 'MATCHED' : 'DISCREPANCY') as 'MATCHED' | 'DISCREPANCY',
      compliancePercentage: 0,
      codeRef: null,
      discrepancyDetails: '',
    }));
    const t0 = performance.now();
    assert.equal(complianceIndex(list), 50);
    assert.ok(performance.now() - t0 < 500, 'индекс должен считаться за миллисекунды');
  });
});
