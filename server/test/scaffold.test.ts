import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generateBackendSkeleton, generateFrontendSkeleton, pascal, translit } from '../src/services/scaffold.js';
import type { ScaffoldEntity, ScaffoldProject, ScaffoldUseCase } from '../src/services/scaffold.js';

const project = (over: Partial<ScaffoldProject> = {}): ScaffoldProject => ({
  id: 1,
  name: 'Система заказов',
  description: 'Учёт заказов',
  arch_pattern: 'CLEAN_ARCHITECTURE',
  backend_stack: 'Express + TS',
  frontend_stack: 'React + Vite',
  ...over,
});

const uc = (over: Partial<ScaffoldUseCase> = {}): ScaffoldUseCase => ({
  id: 1,
  code: 'UC-01',
  title: 'Оформить заказ',
  actor: 'Менеджер',
  preconditions: 'Клиент авторизован',
  main_scenario: 'Выбрать товары\nПроверить остатки',
  postcondition: 'Заказ создан',
  alt_scenarios: JSON.stringify([{ condition: 'нет товара', text: 'Показать ошибку' }]),
  input_fields: JSON.stringify(['Order.total']),
  output_fields: JSON.stringify(['Order.id']),
  ...over,
});

const entity = (over: Partial<ScaffoldEntity> = {}): ScaffoldEntity => ({
  name: 'Order',
  description: 'Заказ',
  fields: JSON.stringify([
    { name: 'id', type: 'number', required: true, constraints: 'PK' },
    { name: 'total', type: 'number', required: true, constraints: '>= 0' },
    { name: 'status', type: 'enum', required: true, constraints: 'NEW, PAID' },
    { name: 'client', type: 'ссылка на Client', required: false, constraints: '' },
    { name: 'note', type: 'string', required: false, constraints: '' },
  ]),
  ...over,
});

const find = (files: { path: string; content: string }[], pattern: RegExp) => files.filter((f) => pattern.test(f.path));
const byPath = (files: { path: string; content: string }[], p: string) => files.find((f) => f.path === p);

describe('translit / pascal — имена файлов и типов', () => {
  it('транслитерирует кириллицу', () => {
    assert.equal(translit('Заказ'), 'Zakaz');
    assert.equal(translit('оформить заказ'), 'oformit zakaz');
    assert.equal(translit('ёлка'), 'yolka');
    assert.equal(translit('Щука'), 'Schuka');
  });

  it('транслит латиницы не меняется', () => {
    assert.equal(translit('OrderCard'), 'OrderCard');
  });

  it('pascal даёт PascalCase и не падает на пустой строке', () => {
    assert.equal(pascal('оформить заказ'), 'ОформитьЗаказ');
    assert.equal(pascal('order total'), 'OrderTotal');
    assert.equal(pascal(''), 'Item');
    assert.equal(pascal('!!!'), 'Item');
  });

  it('транслит выдерживает длинную строку за разумное время', () => {
    const long = 'заказ '.repeat(2000);
    const t0 = performance.now();
    translit(long);
    assert.ok(performance.now() - t0 < 2000);
  });
});

describe('generateBackendSkeleton — каркас бэкенда', () => {
  it('создаёт README, package.json, tsconfig и index', () => {
    const files = generateBackendSkeleton(project(), [uc()], [entity()]);
    assert.ok(byPath(files, 'README.md'));
    assert.ok(byPath(files, 'backend/package.json'));
    assert.ok(byPath(files, 'backend/tsconfig.json'));
    assert.ok(byPath(files, 'backend/src/index.ts'));
  });

  it('package.json — валидный JSON с именем проекта', () => {
    const pkg = JSON.parse(byPath(generateBackendSkeleton(project(), [], []), 'backend/package.json')!.content);
    assert.equal(pkg.name, 'sistema-zakazov-backend');
    assert.equal(pkg.type, 'module');
    assert.ok(pkg.dependencies.express);
  });

  it('на каждую сущность создаёт доменную модель с типами полей', () => {
    const files = generateBackendSkeleton(project(), [], [entity(), { name: 'Client', description: 'Клиент', fields: '[]' }]);
    const domain = byPath(files, 'backend/src/domain/order.ts')!;
    assert.match(domain.content, /export interface Order \{/);
    assert.match(domain.content, /total: number;/);
    assert.match(domain.content, /status: 'NEW' \| 'PAID';/);
    assert.match(domain.content, /client\?: Client \| null;/, 'ссылочное поле должно указывать на тип сущности');
    assert.match(domain.content, /note\?: string;/);
  });

  it('неизвестная ссылка превращается в string', () => {
    const e = entity({ fields: JSON.stringify([{ name: 'owner', type: 'ссылка на Ghost', required: true, constraints: '' }]) });
    const domain = byPath(generateBackendSkeleton(project(), [], [e]), 'backend/src/domain/order.ts')!;
    assert.match(domain.content, /owner: string;/);
  });

  it('на каждый прецедент создаёт DTO и use-case с заглушкой', () => {
    const files = generateBackendSkeleton(project(), [uc()], [entity()]);
    const dto = find(files, /dto\/uc-01.*\.dto\.ts$/);
    const useCase = find(files, /use-cases\/uc-01.*\.ts$/);
    assert.equal(dto.length, 1);
    assert.equal(useCase.length, 1);
    assert.match(dto[0]!.content, /export const .*InputSchema = z\.object\(\{/);
    assert.match(useCase[0]!.content, /throw new Error\('Прецедент UC-01 не реализован'\)/);
    assert.match(useCase[0]!.content, /\/\/ - Выбрать товары/);
    assert.match(useCase[0]!.content, /Альтернатива \(нет товара\): Показать ошибку/);
  });

  it('прецедент без выходных полей получает поле ok', () => {
    const dto = find(generateBackendSkeleton(project(), [uc({ output_fields: '[]' })], []), /\.dto\.ts$/)[0]!;
    assert.match(dto.content, /ok: boolean;/);
  });

  it('index.ts содержит health-эндпоинт и порт из окружения', () => {
    const index = byPath(generateBackendSkeleton(project(), [uc()], []), 'backend/src/index.ts')!;
    assert.match(index.content, /app\.get\('\/health'/);
    assert.match(index.content, /process\.env\.PORT \?\? 3001/);
    assert.match(index.content, /\/\/ UC-01 Оформить заказ/);
  });

  it('имена файлов уникальны даже при совпадении кодов', () => {
    const files = generateBackendSkeleton(
      project(),
      [uc({ id: 1, code: 'UC-01', title: 'Оформить заказ' }), uc({ id: 2, code: 'UC-01', title: 'Оформить заказ' })],
      [],
    );
    const paths = files.map((f) => f.path);
    assert.equal(new Set(paths).size, paths.length, `дубли путей: ${paths.filter((p, i) => paths.indexOf(p) !== i)}`);
  });

  it('кириллица и спецсимволы в названиях не ломают пути', () => {
    const files = generateBackendSkeleton(project({ name: 'Тест / проект "кавычки"' }), [uc({ title: 'Заказ №1 (срочный)' })], [entity()]);
    for (const f of files) assert.doesNotMatch(f.path, /[а-яё]/i, `путь содержит кириллицу: ${f.path}`);
    for (const f of files) assert.doesNotMatch(f.path, /[<>:"|?*]/, `путь содержит недопустимые символы: ${f.path}`);
  });

  it('экранирует кавычки в JSON-полях', () => {
    const e = entity({ fields: JSON.stringify([{ name: 'name', type: 'string', required: true, constraints: "не 'кавычки'" }]) });
    const domain = byPath(generateBackendSkeleton(project(), [], [e]), 'backend/src/domain/order.ts')!;
    assert.match(domain.content, /name: string;/);
  });

  it('пустая модель даёт минимальный, но валидный каркас', () => {
    const files = generateBackendSkeleton(project(), [], []);
    assert.ok(files.length >= 4);
    assert.doesNotThrow(() => JSON.parse(byPath(files, 'backend/package.json')!.content));
    assert.match(byPath(files, 'backend/src/index.ts')!.content, /app\.listen/);
  });

  it('битый JSON в полях не роняет генерацию', () => {
    const files = generateBackendSkeleton(
      project(),
      [uc({ input_fields: 'мусор', alt_scenarios: '{}', output_fields: '123' })],
      [entity({ fields: 'не json' })],
    );
    assert.ok(files.length > 0);
  });

  it('генерирует каркас для 500 прецедентов и 200 сущностей за разумное время', () => {
    const manyUc = Array.from({ length: 500 }, (_, i) => uc({ id: i + 1, code: `UC-${i + 1}`, title: `Прецедент ${i + 1}` }));
    const manyEntities = Array.from({ length: 200 }, (_, i) => entity({ name: `Entity${i}` }));
    const t0 = performance.now();
    const files = generateBackendSkeleton(project(), manyUc, manyEntities);
    const ms = Math.round(performance.now() - t0);
    assert.ok(files.length >= 500 * 2 + 200, `файлов ${files.length}`);
    assert.ok(ms < 10_000, `генерация заняла ${ms} мс`);
    console.log(`      500 прецедентов / 200 сущностей → ${files.length} файлов, ${ms} мс`);
  });
});

describe('generateFrontendSkeleton — каркас фронтенда', () => {
  const windows = [{ name: 'Заказы' }, { name: 'Карточка заказа' }];
  const transitions = [{ action: 'Открыть карточку', from_name: 'Заказы', to_name: 'Карточка заказа' }];

  it('создаёт точку входа, App.tsx и страницы окон', () => {
    const files = generateFrontendSkeleton(project(), windows, transitions);
    assert.ok(byPath(files, 'frontend/src/main.tsx'));
    assert.ok(byPath(files, 'frontend/src/App.tsx'));
    assert.equal(find(files, /frontend\/src\/pages\/.*\.tsx$/).length, 2);
  });

  it('маршруты строятся по названиям окон', () => {
    const app = byPath(generateFrontendSkeleton(project(), windows, transitions), 'frontend/src/App.tsx')!;
    assert.match(app.content, /<Route path="\/zakazy" element=\{<Zakazy \/>\} \/>/);
    assert.match(app.content, /<Route path="\/kartochka-zakaza" element=\{<KartochkaZakaza \/>\} \/>/);
  });

  it('переход становится ссылкой на целевое окно', () => {
    const page = byPath(generateFrontendSkeleton(project(), windows, transitions), 'frontend/src/pages/Zakazy.tsx')!;
    assert.match(page.content, /<a href="\/kartochka-zakaza">Открыть карточку<\/a>/);
  });

  it('окно без переходов получает комментарий-заглушку', () => {
    const page = byPath(generateFrontendSkeleton(project(), windows, transitions), 'frontend/src/pages/KartochkaZakaza.tsx')!;
    assert.match(page.content, /переходов нет/);
  });

  it('без окон каркас всё равно валиден', () => {
    const files = generateFrontendSkeleton(project(), [], []);
    const app = byPath(files, 'frontend/src/App.tsx')!;
    assert.match(app.content, /<Navigate to="\/" replace \/>/);
    assert.doesNotThrow(() => JSON.parse(byPath(files, 'frontend/package.json')!.content));
  });

  it('экранирует HTML в названиях окон', () => {
    const files = generateFrontendSkeleton(project(), [{ name: 'Окно <script>' }], []);
    const page = find(files, /pages\/.*\.tsx$/)[0]!;
    assert.match(page.content, /Окно &lt;script>/);
    assert.doesNotMatch(page.content, /<h1>Окно <script><\/h1>/);
  });

  it('генерирует 300 окон и 600 переходов за разумное время', () => {
    const manyWindows = Array.from({ length: 300 }, (_, i) => ({ name: `Окно ${i}` }));
    const manyTransitions = Array.from({ length: 600 }, (_, i) => ({
      action: `Перейти ${i}`,
      from_name: `Окно ${i % 300}`,
      to_name: `Окно ${(i + 1) % 300}`,
    }));
    const t0 = performance.now();
    const files = generateFrontendSkeleton(project(), manyWindows, manyTransitions);
    const ms = Math.round(performance.now() - t0);
    assert.equal(find(files, /pages\/.*\.tsx$/).length, 300);
    assert.ok(ms < 10_000, `${ms} мс`);
  });
});
