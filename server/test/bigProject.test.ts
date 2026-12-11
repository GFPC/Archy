/**
 * Сквозной тест на «большом проекте»:
 * модель ТЗ → генерация каркаса → реальные файлы на диске → обход → анализ кода
 * → сопоставление с моделью → индекс соответствия.
 *
 * Это проверка всего ядра на объёме, близком к реальному проекту,
 * без БД и без сети.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { analyzeCode } from '../src/services/codeAnalysis.js';
import { checkModel } from '../src/services/modelCheck.js';
import type { ModelSnapshot } from '../src/services/modelCheck.js';
import { cleanupRepo, readRepoFiles } from '../src/services/repo.js';
import { generateBackendSkeleton, generateFrontendSkeleton } from '../src/services/scaffold.js';
import type { ScaffoldEntity, ScaffoldProject, ScaffoldUseCase } from '../src/services/scaffold.js';
import {
  collectModelElements,
  complianceIndex,
  evaluatePairs,
  suggestPairs,
} from '../src/services/verification.js';
import { buildUseCaseDiagram, parseUseCaseDiagram } from '../src/services/plantuml.js';
import { renderSpecMarkdown, DEFAULT_SECTIONS } from '../src/services/exportSpec.js';
import { entityRow, tempDir, transitionRow, useCaseRow, windowRow, writeTree } from './helpers.js';

const dirs: string[] = [];
after(() => {
  for (const d of dirs) cleanupRepo(d);
});

const project: ScaffoldProject = {
  id: 1,
  name: 'Система учёта заказов',
  description: 'Учёт заказов, клиентов и склада',
  arch_pattern: 'CLEAN_ARCHITECTURE',
  backend_stack: 'Express + TypeScript',
  frontend_stack: 'React + Vite',
};

/** Модель ТЗ размера реального проекта: 120 прецедентов, 60 окон, 40 сущностей. */
function bigModel(ucCount = 120, winCount = 60, entCount = 40): ModelSnapshot {
  return {
    useCases: Array.from({ length: ucCount }, (_, i) =>
      useCaseRow({
        id: i + 1,
        code: `UC-${String(i + 1).padStart(3, '0')}`,
        title: `Операция ${i + 1}`,
        actor: `Актор ${i % 7}`,
        input_fields: JSON.stringify(['Order.total']),
        output_fields: JSON.stringify(['Order.id']),
      }),
    ),
    windows: Array.from({ length: winCount }, (_, i) =>
      windowRow({ id: i + 1, name: `Окно ${i + 1}`, use_case_ids: JSON.stringify([(i % ucCount) + 1]) }),
    ),
    transitions: Array.from({ length: winCount - 1 }, (_, i) =>
      transitionRow({
        id: i + 1,
        from_window_id: i + 1,
        to_window_id: i + 2,
        action: `Перейти в окно ${i + 2}`,
        use_case_id: (i % ucCount) + 1,
        from_name: `Окно ${i + 1}`,
        to_name: `Окно ${i + 2}`,
      }),
    ),
    entities: Array.from({ length: entCount }, (_, i) =>
      entityRow({
        id: i + 1,
        name: i === 0 ? 'Order' : `Entity${i}`,
        fields: JSON.stringify([
          { name: 'id', type: 'number', required: true, constraints: 'PK' },
          { name: 'total', type: 'number', required: true, constraints: '>= 0' },
        ]),
      }),
    ),
  };
}

describe('сквозной сценарий на большом проекте', () => {
  it('модель ТЗ из 120 прецедентов проходит проверку полноты', () => {
    const r = checkModel(bigModel());
    assert.equal(r.items.length, 8);
    assert.equal(r.criticalCount, 0, JSON.stringify(r.items.filter((i) => i.status === 'CRITICAL')));
  });

  it('диаграмма прецедентов строится и читается обратно без потерь', () => {
    const model = bigModel();
    const puml = buildUseCaseDiagram(project.name, model.useCases.map((u) => ({ code: u.code, title: u.title, actor: u.actor })));
    const parsed = parseUseCaseDiagram(puml);
    assert.equal(parsed.useCases.length, model.useCases.length);
    assert.equal(parsed.actors.length, 7);
  });

  it('каркас генерируется, ложится на диск, читается и анализируется', () => {
    const model = bigModel(40, 20, 15);
    const useCases: ScaffoldUseCase[] = model.useCases.map((u) => ({
      id: u.id,
      code: u.code,
      title: u.title,
      actor: u.actor,
      preconditions: u.preconditions,
      main_scenario: u.main_scenario,
      postcondition: u.postcondition,
      alt_scenarios: u.alt_scenarios,
      input_fields: u.input_fields,
      output_fields: u.output_fields,
    }));
    const entities: ScaffoldEntity[] = model.entities.map((e) => ({ name: e.name, description: e.description, fields: e.fields }));

    const backend = generateBackendSkeleton(project, useCases, entities);
    const frontend = generateFrontendSkeleton(
      project,
      model.windows.map((w) => ({ name: w.name })),
      model.transitions.map((t) => ({ action: t.action, from_name: t.from_name, to_name: t.to_name })),
    );

    const root = tempDir('archy-e2e-');
    dirs.push(root);
    for (const f of [...backend, ...frontend]) writeTree(root, f.path, f.content);

    const files = readRepoFiles(root);
    assert.equal(files.length, backend.length + frontend.length, 'все сгенерированные файлы должны читаться');

    const code = analyzeCode(files);
    assert.ok(code.endpoints.length >= 1, 'health-эндпоинт должен распознаваться');
    assert.ok(code.classes.length >= 40, `классов ${code.classes.length}`);
    assert.ok(code.models.length >= 15, `моделей ${code.models.length}`);
    assert.ok(code.routes.length >= 20, `маршрутов ${code.routes.length}`);

    // сопоставление модели с кодом и оценка
    const elements = collectModelElements(model);
    const pairs = suggestPairs(elements, code);
    const links = pairs
      .filter((p) => p.codeRef)
      .map((p) => ({ element_kind: p.elementKind, element_id: p.elementId, code_ref: p.codeRef, status: p.status }));
    const evaluated = evaluatePairs(elements, links, code);
    assert.equal(evaluated.length, elements.length);
    const index = complianceIndex(evaluated);
    assert.ok(index >= 0 && index <= 100, `индекс ${index}`);
    // сгенерированный по модели каркас должен узнаваться: часть элементов сопоставится
    const matched = evaluated.filter((e) => e.status !== 'NOT_IMPLEMENTED').length;
    assert.ok(matched > 0, 'каркас, сгенерированный из модели, должен хотя бы частично сопоставиться');
    console.log(
      `      каркас: ${files.length} файлов, ${code.endpoints.length} эндпоинтов, ` +
        `сопоставлено ${matched}/${elements.length}, индекс ${index}%`,
    );
  });

  it('экспорт ТЗ на большой модели укладывается в лимиты', () => {
    const model = bigModel();
    const t0 = performance.now();
    const md = renderSpecMarkdown(
      { projectName: project.name, description: project.description, usecasePuml: null, model, check: checkModel(model) },
      DEFAULT_SECTIONS.map((s) => s.key),
    );
    const ms = Math.round(performance.now() - t0);
    assert.ok(md.length > 40_000, `документ ${md.length} символов`);
    assert.ok(ms < 10_000, `экспорт занял ${ms} мс`);
  });

  it('весь сквозной прогон на 300 прецедентах укладывается в 60 секунд', () => {
    const t0 = performance.now();
    const model = bigModel(300, 150, 100);
    const elements = collectModelElements(model);
    assert.equal(elements.length, 300 + 150 + 149 + 100);

    const useCases: ScaffoldUseCase[] = model.useCases.map((u) => ({
      id: u.id,
      code: u.code,
      title: u.title,
      actor: u.actor,
      preconditions: u.preconditions,
      main_scenario: u.main_scenario,
      postcondition: u.postcondition,
      alt_scenarios: u.alt_scenarios,
      input_fields: u.input_fields,
      output_fields: u.output_fields,
    }));
    const entities: ScaffoldEntity[] = model.entities.map((e) => ({ name: e.name, description: e.description, fields: e.fields }));
    const backend = generateBackendSkeleton(project, useCases, entities);

    const root = tempDir('archy-big-');
    dirs.push(root);
    for (const f of backend) writeTree(root, f.path, f.content);

    const code = analyzeCode(readRepoFiles(root));
    const pairs = suggestPairs(elements, code);
    const evaluated = evaluatePairs(
      elements,
      pairs.filter((p) => p.codeRef).map((p) => ({ element_kind: p.elementKind, element_id: p.elementId, code_ref: p.codeRef!, status: p.status })),
      code,
    );
    const ms = Math.round(performance.now() - t0);

    assert.equal(evaluated.length, elements.length);
    assert.ok(ms < 60_000, `сквозной прогон занял ${ms} мс`);
    console.log(`      300 прецедентов / 150 окон / 100 сущностей → ${backend.length} файлов, полный цикл ${ms} мс`);
  });
});
