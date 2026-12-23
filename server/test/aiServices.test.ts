/**
 * Тесты чистых частей ИИ-линковки, смысловой проверки и патч-гарда.
 * Запросы к модели здесь не выполняются: проверяется то, что код делает
 * с ответом ИИ — каталог, отбрасывание выдуманных символов, цитаты.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyAiLinks, buildCatalogue, symbolKindOfRef, type AiLinkStats, type AiSuggestion, type CatalogSymbol } from '../src/services/aiLinking.js';
import { applySemanticVerdicts, importedRepoFiles, type SemanticStats } from '../src/services/aiSemantic.js';
import { evaluatePatchCandidate, withinChangeBudget } from '../src/services/patchGuard.js';
import type { ModelElement } from '../src/services/verification.js';
import type { EvaluatedElement } from '../src/services/verification.js';
import type { CodeAnalysis } from '../src/services/codeAnalysis.js';

const el = (over: Partial<ModelElement> = {}): ModelElement => ({
  kind: 'USE_CASE',
  id: 1,
  title: 'Оформить заказ',
  requirement: 'Пользователь оформляет заказ',
  keywords: [],
  routes: [],
  fields: [],
  ...over,
});

const stats = (): AiLinkStats => ({
  used: true,
  model: 'test',
  elements: 0,
  symbols: 0,
  answered: 0,
  accepted: 0,
  agreedWithHeuristic: 0,
  overrodeHeuristic: 0,
  keptHeuristicAfterNull: 0,
  noLink: 0,
  rejectedUnknownSymbol: 0,
  rejectedKindMismatch: 0,
  rejectedBadAnswer: 0,
  unanswered: 0,
  latencyMs: 0,
  error: null,
});

const sug = (over: Partial<AiSuggestion> = {}): AiSuggestion => ({
  elementKind: 'USE_CASE',
  elementId: 1,
  elementTitle: 'Оформить заказ',
  requirement: 'Пользователь оформляет заказ',
  codeRef: null,
  score: 0,
  status: 'NOT_FOUND',
  candidates: [],
  source: 'heuristic',
  aiConfidence: null,
  aiReason: null,
  ...over,
});

const SYM_CLASS: CatalogSymbol = { id: 'S1', ref: 'app/orders.py: create_order', kind: 'class', info: '' };
const SYM_ROUTE: CatalogSymbol = { id: 'S2', ref: 'web/src/routes.ts: маршрут /orders', kind: 'route', info: '' };

describe('symbolKindOfRef — тип символа по ссылке', () => {
  it('различает маршрут, эндпоинт, файл, метод и класс', () => {
    assert.equal(symbolKindOfRef('web/routes.ts: маршрут /orders'), 'route');
    assert.equal(symbolKindOfRef('app/api.py: POST /orders'), 'endpoint');
    assert.equal(symbolKindOfRef('app/orders.py: файл прецедента'), 'file');
    assert.equal(symbolKindOfRef('app/orders.py: create_order()'), 'method');
    assert.equal(symbolKindOfRef('app/orders.py: create_order'), 'class');
  });

  it('не падает на ссылке без двоеточия', () => {
    assert.equal(symbolKindOfRef('что-то'), 'class');
  });
});

describe('buildCatalogue — закрытый список символов для ИИ', () => {
  const code = {
    files: 1,
    languages: ['Python'],
    endpoints: [{ path: '/orders', method: 'POST', repoFile: 'app/api.py', framework: 'FastAPI', handler: 'create_order', line: 3 }],
    classes: [
      { name: 'create_order', repoFile: 'app/orders.py', line: 1, kind: 'function', methods: [], fields: [], note: '' },
      { name: 'Order', repoFile: 'app/models.py', line: 1, kind: 'class', methods: [], fields: [] },
    ],
    routes: [],
    models: [{ name: 'Order', repoFile: 'app/models.py', line: 1, fields: [{ name: 'id', nullable: false }] }],
    index: new Map<string, string>(),
  } as unknown as CodeAnalysis;

  it('нумерует символы S1..Sn и не повторяет ссылки', () => {
    const cat = buildCatalogue(code, [sug({ codeRef: 'app/orders.py: create_order', status: 'SUGGESTED' })]);
    const refs = cat.map((s) => s.ref);
    assert.equal(new Set(refs).size, refs.length, 'ссылки не должны дублироваться');
    assert.ok(cat.every((s, i) => s.id === `S${i + 1}`), 'идентификаторы идут подряд');
  });

  it('соблюдает лимит каталога', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({
      name: `f${i}`, repoFile: 'app/x.py', line: i, kind: 'function', methods: [], fields: [], note: '',
    }));
    const cat = buildCatalogue({ ...code, classes: many } as unknown as CodeAnalysis, [], 50);
    assert.ok(cat.length <= 50, `каталог ${cat.length} больше лимита`);
  });

  it('в каталог попадают кандидаты эвристик, даже если их нет в разборе', () => {
    const cat = buildCatalogue(code, [sug({ candidates: [{ codeRef: 'app/ghost.py: ghost', score: 3 }] })]);
    assert.ok(cat.some((s) => s.ref === 'app/ghost.py: ghost'));
  });
});

describe('applyAiLinks — ИИ предлагает, код проверяет', () => {
  it('принимает символ из каталога и ставит source=ai', () => {
    const base = [sug({ codeRef: null, status: 'NOT_FOUND' })];
    const s = stats();
    applyAiLinks([el()], base, [SYM_CLASS], [{ el: 'E1', sym: 'S1', confidence: 0.9, reason: 'обработчик заказа' }], s);
    assert.equal(base[0]!.codeRef, SYM_CLASS.ref);
    assert.equal(base[0]!.source, 'ai');
    assert.equal(base[0]!.aiReason, 'обработчик заказа');
    assert.equal(base[0]!.status, 'SUGGESTED');
    assert.equal(s.accepted, 1);
    assert.equal(s.overrodeHeuristic, 1);
  });

  it('отбрасывает выдуманный символ, которого нет в каталоге', () => {
    const base = [sug()];
    const s = stats();
    applyAiLinks([el()], base, [SYM_CLASS], [{ el: 'E1', sym: 'S99', confidence: 0.95, reason: 'придумал' }], s);
    assert.equal(base[0]!.codeRef, null, 'ссылка не должна появиться');
    assert.equal(s.rejectedUnknownSymbol, 1);
    assert.equal(s.accepted, 0);
  });

  it('отбрасывает символ не того типа: маршрут не может реализовывать сущность', () => {
    const base = [sug({ elementKind: 'ENTITY' })];
    const s = stats();
    applyAiLinks([el({ kind: 'ENTITY' })], base, [SYM_ROUTE], [{ el: 'E1', sym: 'S2', confidence: 0.9, reason: 'маршрут' }], s);
    assert.equal(base[0]!.codeRef, null);
    assert.equal(s.rejectedKindMismatch, 1);
  });

  it('совпадение с эвристикой даёт source=both', () => {
    const base = [sug({ codeRef: SYM_CLASS.ref, status: 'SUGGESTED', score: 4 })];
    const s = stats();
    applyAiLinks([el()], base, [SYM_CLASS], [{ el: 'E1', sym: 'S1', confidence: 0.8, reason: 'то же' }], s);
    assert.equal(base[0]!.source, 'both');
    assert.equal(s.agreedWithHeuristic, 1);
    assert.equal(s.overrodeHeuristic, 0);
  });

  it('низкая уверенность не перебивает эвристику', () => {
    const base = [sug({ codeRef: 'app/other.py: heuristic', status: 'SUGGESTED', score: 3 })];
    const s = stats();
    applyAiLinks([el()], base, [SYM_CLASS], [{ el: 'E1', sym: 'S1', confidence: 0.2, reason: 'наверное' }], s);
    assert.equal(base[0]!.codeRef, 'app/other.py: heuristic', 'эвристика должна остаться');
    assert.equal(s.overrodeHeuristic, 0);
  });

  it('null от ИИ снимает слабую эвристику', () => {
    const base = [sug({ codeRef: 'app/weak.py: weak', status: 'SUGGESTED', score: 2 })];
    const s = stats();
    applyAiLinks([el()], base, [SYM_CLASS], [{ el: 'E1', sym: null, confidence: 0.7, reason: 'не нашёл' }], s);
    assert.equal(base[0]!.codeRef, null);
    assert.equal(base[0]!.status, 'NOT_FOUND');
    assert.equal(s.noLink, 1);
  });

  it('null от ИИ оставляет сильную эвристику', () => {
    const base = [sug({ codeRef: 'app/strong.py: strong', status: 'SUGGESTED', score: 6 })];
    const s = stats();
    applyAiLinks([el()], base, [SYM_CLASS], [{ el: 'E1', sym: null, confidence: 0.7, reason: 'не нашёл' }], s);
    assert.equal(base[0]!.codeRef, 'app/strong.py: strong');
    assert.equal(s.keptHeuristicAfterNull, 1);
  });

  it('мусорный ответ не ломает разбор: чужие элементы и дубли отклоняются', () => {
    const base = [sug()];
    const s = stats();
    applyAiLinks(
      [el()],
      base,
      [SYM_CLASS],
      [
        { el: 'E99', sym: 'S1', confidence: 0.9, reason: 'нет такого элемента' },
        { el: 'E1', sym: 'S1', confidence: 0.9, reason: 'первый' },
        { el: 'E1', sym: 'S1', confidence: 0.9, reason: 'дубль' },
        { el: 42, sym: 'S1' },
        null,
      ],
      s,
    );
    assert.equal(s.accepted, 1, 'принят должен быть только первый валидный ответ');
    assert.ok(s.rejectedBadAnswer >= 3, `отклонено ${s.rejectedBadAnswer}`);
    assert.equal(s.unanswered, 0);
  });

  it('уверенность вне диапазона зажимается в 0..1', () => {
    const base = [sug()];
    const s = stats();
    applyAiLinks([el()], base, [SYM_CLASS], [{ el: 'E1', sym: 'S1', confidence: 7, reason: '' }], s);
    assert.equal(base[0]!.aiConfidence, 1);
  });

  it('несколько элементов обрабатываются независимо', () => {
    const base = [sug({ elementId: 1 }), sug({ elementId: 2, elementKind: 'WINDOW', elementTitle: 'Заказы' })];
    const s = stats();
    applyAiLinks(
      [el({ id: 1 }), el({ id: 2, kind: 'WINDOW', title: 'Заказы' })],
      base,
      [SYM_CLASS, SYM_ROUTE],
      [
        { el: 'E1', sym: 'S1', confidence: 0.9, reason: 'создание' },
        { el: 'E2', sym: 'S2', confidence: 0.9, reason: 'маршрут' },
      ],
      s,
    );
    assert.equal(base[0]!.codeRef, SYM_CLASS.ref);
    assert.equal(base[1]!.codeRef, SYM_ROUTE.ref);
    assert.equal(s.unanswered, 0);
  });
});

describe('applySemanticVerdicts — вердикт только с цитатой из кода', () => {
  const ev = (over: Partial<EvaluatedElement> = {}): EvaluatedElement => ({
    elementKind: 'USE_CASE',
    elementId: 1,
    elementTitle: 'Оформить заказ',
    requirement: 'Оформить заказ',
    status: 'MATCHED',
    compliancePercentage: 100,
    codeRef: 'app/orders.py: create_order',
    discrepancyDetails: '',
    ...over,
  });

  const st = (): SemanticStats => ({
    used: true,
    checkedElements: 0,
    requirements: 0,
    implemented: 0,
    missing: 0,
    unclear: 0,
    quotesRejected: 0,
    latencyMs: 0,
    errors: [],
  });

  const HAY = 'if len(items) > 3: raise ValueError("не более 3 книг")';

  it('подтверждённая цитата засчитывается как implemented', () => {
    const s = st();
    const r = applySemanticVerdicts(
      ev(),
      [{ text: 'не более 3 книг', verdict: 'implemented', evidence: 'if len(items) > 3: raise ValueError' }],
      HAY,
      s,
    );
    assert.equal(r.status, 'MATCHED');
    assert.equal(s.implemented, 1);
    assert.equal(s.quotesRejected, 0);
  });

  it('выдуманная цитата не засчитывается: оценка снижается, требование непроверено', () => {
    const s = st();
    const r = applySemanticVerdicts(
      ev(),
      [{ text: 'не более 3 книг', verdict: 'implemented', evidence: 'if len(items) > 99: raise SystemExit' }],
      HAY,
      s,
    );
    assert.equal(s.implemented, 0, 'выдуманная цитата не даёт implemented');
    assert.equal(s.quotesRejected, 1);
    assert.equal(r.compliancePercentage, 90, 'непроверенное требование снижает процент');
    assert.match(r.discrepancyDetails, /не подтверждено цитатой/);
  });

  it('слишком короткая цитата не считается доказательством', () => {
    const s = st();
    applySemanticVerdicts(ev(), [{ text: 'x', verdict: 'implemented', evidence: 'len' }], HAY, s);
    assert.equal(s.quotesRejected, 1);
    assert.equal(s.implemented, 0);
  });

  it('missing даёт DISCREPANCY, а полное отсутствие реализации — NOT_IMPLEMENTED', () => {
    const s1 = st();
    const partial = applySemanticVerdicts(
      ev(),
      [
        { text: 'правило 1', verdict: 'implemented', evidence: 'if len(items) > 3: raise ValueError' },
        { text: 'правило 2', verdict: 'missing', evidence: '' },
      ],
      HAY,
      s1,
    );
    assert.equal(partial.status, 'DISCREPANCY');
    assert.equal(partial.compliancePercentage, 50);

    const s2 = st();
    const none = applySemanticVerdicts(ev(), [{ text: 'правило', verdict: 'missing', evidence: '' }], HAY, s2);
    assert.equal(none.status, 'NOT_IMPLEMENTED');
    assert.equal(none.compliancePercentage, 0);
  });

  it('unclear не засчитывается ни как реализованное, ни как отсутствующее', () => {
    const s = st();
    const r = applySemanticVerdicts(ev(), [{ text: 'правило', verdict: 'unclear', evidence: '' }], HAY, s);
    assert.equal(s.unclear, 1);
    assert.equal(s.missing, 0);
    assert.equal(s.implemented, 0);
    assert.notEqual(r.compliancePercentage, 0, 'процент не должен падать до нуля');
  });

  it('цитата с переносами и пробелами сравнивается по нормализованному тексту', () => {
    const s = st();
    applySemanticVerdicts(
      ev(),
      [{ text: 'правило', verdict: 'implemented', evidence: 'if   len(items) > 3:\n  raise ValueError' }],
      'if len(items) > 3: raise ValueError("не более 3 книг")',
      s,
    );
    assert.equal(s.implemented, 1);
    assert.equal(s.quotesRejected, 0);
  });

  it('пустые и некорректные записи пропускаются, а не считаются вердиктом', () => {
    const s = st();
    const r = applySemanticVerdicts(ev(), [{ text: '', verdict: 'missing' }, { verdict: 'implemented' }, null], HAY, s);
    assert.equal(s.requirements, 0);
    assert.equal(r.status, 'MATCHED', 'без вердиктов оценка не меняется');
  });
});

describe('importedRepoFiles — файлы, от которых зависит правило', () => {
  const known = ['backend/app/readers/service.py', 'backend/app/orders/rules.py', 'backend/app/models.py'];

  it('находит относительный импорт Python', () => {
    const files = importedRepoFiles('backend/app/readers/service.py', 'from ..orders.rules import limit_check', known);
    assert.ok(files.includes('backend/app/orders/rules.py'), `получено: ${files.join(', ')}`);
  });

  it('находит абсолютный импорт Python', () => {
    const files = importedRepoFiles('backend/app/orders/api.py', 'from app.models import Order', known);
    assert.ok(files.includes('backend/app/models.py'), `получено: ${files.join(', ')}`);
  });

  it('находит относительный импорт TypeScript', () => {
    const knownTs = ['web/src/pages/Orders.tsx', 'web/src/api.ts'];
    const files = importedRepoFiles('web/src/pages/Orders.tsx', "import { api } from '../api'", knownTs);
    assert.ok(files.includes('web/src/api.ts'), `получено: ${files.join(', ')}`);
  });

  it('не возвращает сам файл и не падает на неизвестных модулях', () => {
    const files = importedRepoFiles('backend/app/readers/service.py', 'from .service import x\nimport nothing', known);
    assert.ok(!files.includes('backend/app/readers/service.py'));
    assert.deepEqual(importedRepoFiles('a.py', 'from unknown.mod import y', ['b.py']), []);
  });
});

describe('evaluatePatchCandidate / withinChangeBudget — патч не портит файл', () => {
  const original = 'def f():\n    return 1\n';

  it('принимает отличающийся текст без синтаксической ошибки', () => {
    assert.equal(evaluatePatchCandidate(original, 'def f():\n    return 2\n', null).ok, true);
  });

  it('отклоняет пустой файл', () => {
    const r = evaluatePatchCandidate(original, '   \n', null);
    assert.equal(r.ok, false);
    assert.match(r.reason, /не содержит текст файла/);
  });

  it('отклоняет текст с синтаксической ошибкой', () => {
    const r = evaluatePatchCandidate(original, 'def f(:\n', 'SyntaxError: invalid syntax');
    assert.equal(r.ok, false);
    assert.match(r.reason, /синтаксическая ошибка/);
  });

  it('отклоняет неизменившийся файл', () => {
    const r = evaluatePatchCandidate(original, original, null);
    assert.equal(r.ok, false);
    assert.match(r.reason, /изменений нет/);
  });

  it('бюджет изменений: мелкая файла — до 40 строк, большой — не больше 60%', () => {
    const small = original;
    assert.equal(withinChangeBudget(small, 5), true);
    const big = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
    assert.equal(withinChangeBudget(big, 100), true, '100 <= 120');
    assert.equal(withinChangeBudget(big, 130), false, '130 > 120');
  });
});
