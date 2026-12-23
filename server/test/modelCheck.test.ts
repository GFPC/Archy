import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkModel,
  computeUseCaseStatus,
  findUnreachableWindows,
  isUseCaseComplete,
} from '../src/services/modelCheck.js';
import type { ModelSnapshot } from '../src/services/modelCheck.js';
import { entityRow, transitionRow, useCaseRow, windowRow } from './helpers.js';

const snapshot = (over: Partial<ModelSnapshot> = {}): ModelSnapshot => ({
  useCases: [useCaseRow()],
  windows: [windowRow({ id: 1, name: 'Заказы' }), windowRow({ id: 2, name: 'Карточка', use_case_ids: '[]' })],
  transitions: [transitionRow()],
  entities: [entityRow()],
  ...over,
});

const item = (r: ReturnType<typeof checkModel>, key: string) => r.items.find((i) => i.key === key)!;

describe('isUseCaseComplete / computeUseCaseStatus', () => {
  it('заполненный прецедент — FILLED', () => {
    assert.equal(isUseCaseComplete(useCaseRow()), true);
    assert.equal(computeUseCaseStatus(useCaseRow()), 'FILLED');
  });

  it('без предусловий, сценария или постусловия — DRAFT', () => {
    for (const field of ['preconditions', 'main_scenario', 'postcondition']) {
      const uc = useCaseRow({ [field]: null });
      assert.equal(isUseCaseComplete(uc), false, `без ${field} должен быть черновик`);
      assert.equal(computeUseCaseStatus(uc), 'DRAFT');
    }
  });

  it('пустая строка и пробелы считаются незаполненными', () => {
    assert.equal(isUseCaseComplete(useCaseRow({ preconditions: '   ' })), false);
    assert.equal(isUseCaseComplete(useCaseRow({ main_scenario: '\n\t ' })), false);
  });

  it('альтернативные сценарии необязательны, но битый JSON не роняет проверку', () => {
    assert.equal(isUseCaseComplete(useCaseRow({ alt_scenarios: '[]' })), true);
    assert.equal(isUseCaseComplete(useCaseRow({ alt_scenarios: 'не json' })), true);
    assert.equal(isUseCaseComplete(useCaseRow({ alt_scenarios: null })), true);
  });
});

describe('checkModel — проверка полноты модели ТЗ', () => {
  it('полная модель не имеет критичных замечаний', () => {
    const r = checkModel(snapshot());
    assert.equal(r.criticalCount, 0, JSON.stringify(r.items.filter((i) => i.status === 'CRITICAL')));
    assert.ok(r.passedCount > 0);
    assert.equal(r.items.length, 8, 'должно быть 8 проверок');
    assert.match(r.checkedAt, /^\d{4}-\d{2}-\d{2}T/);
  });

  it('пустая модель: критично отсутствие прецедентов и сущностей', () => {
    const r = checkModel({ useCases: [], windows: [], transitions: [], entities: [] });
    assert.equal(item(r, 'use-cases-exist').status, 'CRITICAL');
    assert.equal(item(r, 'entities-exist').status, 'CRITICAL');
    assert.ok(r.criticalCount >= 2);
  });

  it('незаполненные прецеденты дают WARN, но не CRITICAL', () => {
    const r = checkModel(snapshot({ useCases: [useCaseRow({ postcondition: null })] }));
    assert.equal(item(r, 'use-cases-filled').status, 'WARN');
    assert.match(item(r, 'use-cases-filled').detail ?? '', /UC-01/);
  });

  it('прецедент без окна — WARN со списком', () => {
    const r = checkModel(snapshot({ windows: [windowRow({ use_case_ids: '[]' })] }));
    assert.equal(item(r, 'use-cases-have-window').status, 'WARN');
  });

  it('недостижимые окна — критичное замечание', () => {
    const r = checkModel(
      snapshot({
        windows: [windowRow({ id: 1 }), windowRow({ id: 2, name: 'Сирота', use_case_ids: '[]' }), windowRow({ id: 3, name: 'Ещё', use_case_ids: '[]' })],
        transitions: [transitionRow({ from_window_id: 1, to_window_id: 2 })],
      }),
    );
    assert.equal(item(r, 'windows-reachable').status, 'CRITICAL');
    assert.match(item(r, 'windows-reachable').detail ?? '', /Ещё/);
  });

  it('переход без прецедента — WARN', () => {
    const r = checkModel(snapshot({ transitions: [transitionRow({ use_case_id: null })] }));
    assert.equal(item(r, 'transitions-linked').status, 'WARN');
  });

  it('поля прецедента, отсутствующие в модели данных — WARN', () => {
    const r = checkModel(snapshot({ useCases: [useCaseRow({ input_fields: JSON.stringify(['Ghost.field']) })] }));
    assert.equal(item(r, 'fields-in-model').status, 'WARN');
    assert.match(item(r, 'fields-in-model').detail ?? '', /Ghost\.field/);
  });

  it('поля без ограничений — WARN; ссылочные поля не считаются', () => {
    const r = checkModel(
      snapshot({
        entities: [
          entityRow({
            fields: JSON.stringify([
              { name: 'id', type: 'number', required: true, constraints: '' },
              { name: 'order', type: 'ссылка на Order', required: true, constraints: '' },
            ]),
          }),
        ],
      }),
    );
    assert.equal(item(r, 'fields-constraints').status, 'WARN');
    assert.match(item(r, 'fields-constraints').detail ?? '', /Order\.id/);
    assert.doesNotMatch(item(r, 'fields-constraints').detail ?? '', /Order\.order/);
  });

  it('битый JSON в колонках не роняет проверку', () => {
    const r = checkModel(
      snapshot({
        useCases: [useCaseRow({ input_fields: 'мусор', alt_scenarios: '{}' })],
        windows: [windowRow({ use_case_ids: 'строка' })],
        entities: [entityRow({ fields: '123' })],
      }),
    );
    assert.equal(r.items.length, 8);
    assert.equal(typeof r.criticalCount, 'number');
  });

  it('проверяет модель с 1000 прецедентов и 500 окон за разумное время', () => {
    const big = snapshot({
      useCases: Array.from({ length: 1000 }, (_, i) => useCaseRow({ id: i + 1, code: `UC-${i + 1}`, title: `Прецедент ${i + 1}` })),
      windows: Array.from({ length: 500 }, (_, i) => windowRow({ id: i + 1, name: `Окно ${i + 1}` })),
      transitions: Array.from({ length: 499 }, (_, i) => transitionRow({ id: i + 1, from_window_id: i + 1, to_window_id: i + 2 })),
      entities: Array.from({ length: 100 }, (_, i) => entityRow({ id: i + 1, name: `Entity${i}` })),
    });
    const t0 = performance.now();
    const r = checkModel(big);
    const ms = Math.round(performance.now() - t0);
    assert.equal(r.items.length, 8);
    assert.ok(ms < 10_000, `проверка заняла ${ms} мс`);
    console.log(`      1000 прецедентов / 500 окон → ${ms} мс`);
  });
});

describe('findUnreachableWindows — достижимость окон', () => {
  const w = (id: number, name = `W${id}`) => windowRow({ id, name });

  it('нет окон — пустой результат', () => assert.deepEqual(findUnreachableWindows([], []), []));

  it('единственное окно без переходов достижимо', () => {
    assert.deepEqual(findUnreachableWindows([w(1)], []), []);
  });

  it('два окна без переходов — оба недостижимы', () => {
    assert.deepEqual(findUnreachableWindows([w(1), w(2)], []).sort(), ['W1', 'W2']);
  });

  it('цепочка от точки входа: все достижимы', () => {
    const transitions = [transitionRow({ from_window_id: 1, to_window_id: 2 }), transitionRow({ from_window_id: 2, to_window_id: 3 })];
    assert.deepEqual(findUnreachableWindows([w(1), w(2), w(3)], transitions), []);
  });

  it('изолированное окно определяется как недостижимое', () => {
    const transitions = [transitionRow({ from_window_id: 1, to_window_id: 2 })];
    assert.deepEqual(findUnreachableWindows([w(1), w(2), w(3, 'Сирота')], transitions), ['Сирота']);
  });

  it('цикл без окна без входящих переходов: группа достижима', () => {
    const transitions = [transitionRow({ from_window_id: 1, to_window_id: 2 }), transitionRow({ from_window_id: 2, to_window_id: 1 })];
    assert.deepEqual(findUnreachableWindows([w(1), w(2)], transitions), []);
  });

  it('результат не зависит от порядка, в котором окна созданы', () => {
    const transitions = [
      transitionRow({ id: 1, from_window_id: 1, to_window_id: 2 }),
      transitionRow({ id: 2, from_window_id: 2, to_window_id: 1 }),
      transitionRow({ id: 3, from_window_id: 3, to_window_id: 4 }),
      transitionRow({ id: 4, from_window_id: 4, to_window_id: 3 }),
    ];
    const straight = findUnreachableWindows([w(1), w(2), w(3), w(4)], transitions);
    const shuffled = findUnreachableWindows([w(3), w(4), w(1), w(2)], transitions);
    assert.deepEqual(straight, shuffled, 'порядок окон не должен влиять');
    assert.equal(straight.length, 2, 'второй замкнутый контур недостижим из первого');
  });

  it('два независимых цикла: к части окон нет пути', () => {
    const transitions = [
      transitionRow({ id: 1, from_window_id: 1, to_window_id: 2 }),
      transitionRow({ id: 2, from_window_id: 2, to_window_id: 1 }),
      transitionRow({ id: 3, from_window_id: 3, to_window_id: 4 }),
      transitionRow({ id: 4, from_window_id: 4, to_window_id: 3 }),
    ];
    assert.deepEqual(findUnreachableWindows([w(1), w(2), w(3), w(4)], transitions).sort(), ['W3', 'W4']);
  });

  it('навигация с возвратом в каталог: окна достижимы от первого окна', () => {
    const transitions = [
      transitionRow({ from_window_id: 1, to_window_id: 2 }),
      transitionRow({ from_window_id: 2, to_window_id: 1 }),
      transitionRow({ from_window_id: 1, to_window_id: 3 }),
      transitionRow({ from_window_id: 3, to_window_id: 4 }),
      transitionRow({ from_window_id: 4, to_window_id: 1 }),
    ];
    assert.deepEqual(findUnreachableWindows([w(1), w(2), w(3), w(4), w(5, 'Сирота')], transitions), ['Сирота']);
  });

  it('переход на несуществующее окно не ломает обход', () => {
    const transitions = [transitionRow({ from_window_id: 1, to_window_id: 999 })];
    assert.deepEqual(findUnreachableWindows([w(1), w(2)], transitions), ['W2']);
  });

  it('несколько точек входа: достижимы оба поддерева', () => {
    const transitions = [
      transitionRow({ from_window_id: 1, to_window_id: 3 }),
      transitionRow({ from_window_id: 2, to_window_id: 4 }),
    ];
    assert.deepEqual(findUnreachableWindows([w(1), w(2), w(3), w(4)], transitions), []);
  });

  it('обходит граф из 2000 окон и 4000 переходов', () => {
    const windows = Array.from({ length: 2000 }, (_, i) => w(i + 1));
    const transitions = Array.from({ length: 4000 }, (_, i) =>
      transitionRow({ id: i + 1, from_window_id: (i % 2000) + 1, to_window_id: ((i * 7) % 2000) + 1 }),
    );
    const t0 = performance.now();
    const res = findUnreachableWindows(windows, transitions);
    const ms = Math.round(performance.now() - t0);
    assert.ok(Array.isArray(res));
    assert.ok(ms < 5000, `обход занял ${ms} мс`);
  });
});
