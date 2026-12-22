import { json } from '../db.js';
import type { ElementKind, ElementStatus, LinkStatus } from '../types.js';
import type { CodeAnalysis } from './codeAnalysis.js';
import type { ModelSnapshot } from './modelCheck.js';
import { translit } from './scaffold.js';
import { routeMatches } from './astAnalysis.js';
import { baseIdent, bestFileMatch, identKey as identKeyOf, nameKeys } from './ruEn.js';

export interface ModelElement {
  kind: ElementKind;
  id: number;
  title: string;
  /** требование модели ТЗ, по которому проверяется код */
  requirement: string;
  /** ключевые слова для поиска в коде */
  keywords: string[];
  /** ожидаемые маршруты (для окон и переходов) */
  routes: string[];
  /** ожидаемые поля (для сущностей) */
  fields: string[];
  /** альтернативные сценарии прецедента (для смысловой проверки ИИ) */
  alternatives?: string;
  /** окна перехода (для детерминированной проверки по маршрутам и навигации) */
  fromWindowId?: number;
  toWindowId?: number;
}

export interface Suggestion {
  elementKind: ElementKind;
  elementId: number;
  elementTitle: string;
  requirement: string;
  codeRef: string | null;
  score: number;
  status: LinkStatus;
  candidates: { codeRef: string; score: number }[];
}

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/gi, ' ')
    .trim();

const tokens = (s: string) =>
  normalize(s)
    .split(' ')
    .filter((t) => t.length > 2 && !STOP.has(t));

const STOP = new Set([
  'для', 'или', 'при', 'как', 'это', 'все', 'его', 'она', 'они', 'быть', 'после', 'перед', 'через', 'который',
  'система', 'пользователь', 'окно', 'разд', 'также', 'если', 'только', 'более', 'менее', 'уже', 'нет', 'да',
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'are', 'was', 'will', 'can', 'all', 'not', 'use', 'case',
  'на', 'по', 'из', 'во', 'со', 'не', 'ни', 'то', 'же', 'ли', 'об',
]);

/** Глаголы навигации не различают окна: при поиске цели перехода их отбрасываем. */
const ACTION_STOP = new Set([
  'открыть', 'открывает', 'открывается', 'нажать', 'нажимает', 'перейти', 'переходит', 'выбрать',
  'выбирает', 'закрыть', 'закрывает', 'показать', 'показывает', 'вернуться', 'нажатие',
]);

/** Латиница-«слепок» названия: «Создание заявки» -> sozdaniezayavki. */
const slugKey = (s: string) =>
  translit(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

/** Нормализованный идентификатор кода: FormaZayavki / forma-zayavki -> formazayavki. */
const identKey = identKeyOf;

/** Латинские ключи русского названия: транслит + словарь предметных слов. */
const ruKeys = (s: string) => [slugKey(s), ...nameKeys(s)].filter((k, i, arr) => k.length > 3 && arr.indexOf(k) === i);

/** Собирает элементы модели ТЗ, которые проверяются при верификации (п. 1.10, 1.12). */
export function collectModelElements(model: ModelSnapshot): ModelElement[] {
  const out: ModelElement[] = [];
  const windowNames = new Map(model.windows.map((w) => [Number(w.id), w.name]));

  for (const uc of model.useCases) {
    const steps = (uc.main_scenario ?? '').split(/\r?\n/).filter((s) => s.trim());
    out.push({
      kind: 'USE_CASE',
      id: Number(uc.id),
      title: `${uc.code} ${uc.title}`,
      requirement: [uc.preconditions, uc.main_scenario, uc.postcondition].filter(Boolean).join('\n'),
      keywords: [...tokens(uc.title), ...tokens(uc.actor), ...steps.flatMap((s) => tokens(s)).slice(0, 12)],
      routes: [],
      fields: [...json<string[]>(uc.input_fields, []), ...json<string[]>(uc.output_fields, [])],
      alternatives: json<{ condition: string; text: string }[]>(uc.alt_scenarios, [])
        .map((a) => `Если ${a.condition}: ${a.text}`)
        .join('\n'),
    });
  }

  for (const w of model.windows) {
    out.push({
      kind: 'WINDOW',
      id: Number(w.id),
      title: w.name,
      requirement: `Окно «${w.name}» интерфейса системы`,
      keywords: tokens(w.name),
      routes: [`/${w.name}`],
      fields: [],
    });
  }

  for (const t of model.transitions) {
    out.push({
      kind: 'TRANSITION',
      id: Number(t.id),
      title: `${t.from_name} → ${t.to_name}`,
      requirement: `Переход «${t.action}» из окна «${t.from_name}» в окно «${t.to_name}»` +
        (t.transition_condition ? ` при условии «${t.transition_condition}»` : ''),
      keywords: tokens(t.action),
      routes: [`/${t.to_name}`],
      fields: [],
      fromWindowId: Number(t.from_window_id),
      toWindowId: Number(t.to_window_id),
    });
  }

  for (const e of model.entities) {
    const fields = json<{ name: string }[]>(e.fields, []).map((f) => f.name);
    out.push({
      kind: 'ENTITY',
      id: Number(e.id),
      title: e.name,
      requirement: `Сущность ${e.name}: поля ${fields.join(', ')}`,
      keywords: [e.name.toLowerCase()],
      routes: [],
      fields,
    });
  }

  void windowNames;
  return out;
}

/** Предлагает пары «элемент модели — элемент кода» по названиям, маршрутам и структуре (п. 1.11). */
export function suggestPairs(elements: ModelElement[], code: CodeAnalysis): Suggestion[] {
  return elements.map((el) => {
    const candidates: { codeRef: string; score: number }[] = [];

    if (el.kind === 'USE_CASE') {
      const wants = el.keywords.slice(0, 10);
      // для русских названий сравниваем транслитерированные «слепки»
      const wantKeys = wants.map((w) => slugKey(w)).filter((k) => k.length > 3);
      const titleKey = slugKey(el.title.replace(/^UC-\d+\s*/i, ''));

      for (const cls of code.classes) {
        const name = normalize(cls.name);
        const key = identKey(cls.name);
        let score = 0;
        if (wants.some((w) => name.includes(w.replace(/\s+/g, '')))) score += 3;
        if (wantKeys.some((k) => key.includes(k))) score += 4;
        // файл use-cases/uc-01-... содержит код и ключ названия
        const fileKey = identKey(cls.repoFile);
        if (titleKey && fileKey.includes(titleKey)) score += 4;
        // реализация прецедента — файл в каталоге use-cases, DTO — вспомогательный элемент
        if (/use-?cases?\//i.test(cls.repoFile)) score += 5;
        if (/\/dto\//i.test(cls.repoFile) || /(Input|Output)$/.test(cls.name)) score -= 4;
        if (/use\s?case|service|handler|command/i.test(cls.name)) score += 1;
        const body = `${cls.name} ${cls.methods.map((m) => m.name).join(' ')}`.toLowerCase();
        score += wants.filter((w) => body.includes(w)).length * 0.5;
        if (score > 0) candidates.push({ codeRef: `${cls.repoFile}: ${cls.name}`, score });
      }
      for (const fn of code.classes.flatMap((c) => c.methods.map((m) => ({ ...m, file: c.repoFile })))) {
        const name = normalize(fn.name);
        const key = identKey(fn.name);
        let score = 0;
        if (wants.some((w) => name.includes(w.replace(/\s+/g, '')))) score += 2.5;
        if (wantKeys.some((k) => key.includes(k))) score += 3;
        if (score > 0) candidates.push({ codeRef: `${fn.file}: ${fn.name}()`, score });
      }
      for (const ep of code.endpoints) {
        const path = normalize(ep.path);
        if (wants.some((w) => path.includes(w.replace(/\s+/g, '')))) {
          candidates.push({ codeRef: `${ep.repoFile}: ${ep.method} ${ep.path}`, score: 2 });
        }
      }
      // файлы, имя которых содержит код прецедента (uc-01-...)
      const codeKey = identKey(el.title.split(/\s+/)[0] ?? '');
      if (codeKey) {
        for (const [file] of code.index) {
          if (identKey(file).includes(codeKey)) candidates.push({ codeRef: `${file}: файл прецедента`, score: 3 });
        }
      }
    }

    if (el.kind === 'WINDOW' || el.kind === 'TRANSITION') {
      const isTransition = el.kind === 'TRANSITION';
      const windowName = isTransition ? (el.title.split('→')[1] ?? el.title) : el.title;
      const keys = ruKeys(windowName);
      const actionKeys = isTransition
        ? el.keywords.map((k) => slugKey(k)).filter((k) => k.length > 3 && !ACTION_STOP.has(k))
        : [];
      for (const r of code.routes) {
        const route = normalize(r.route);
        let score = 0;
        if (route === normalize(el.title)) score += 4;
        else if (route.includes(normalize(el.title)) || normalize(el.title).includes(route.replace(/^\/|\/$/g, ''))) score += 2;
        if (keys.some((k) => identKey(r.route).includes(k))) score += 4;
        if (actionKeys.some((k) => identKey(r.route).includes(k))) score += 3;
        if (el.keywords.some((k) => route.includes(k))) score += 1;
        if (score > 0) candidates.push({ codeRef: `${r.repoFile}: маршрут ${r.route}`, score });
      }
      for (const cls of code.classes) {
        if (!/page|view|form|screen|component/i.test(cls.name)) continue;
        const key = identKey(cls.name);
        let score = el.keywords.filter((k) => normalize(cls.name).includes(k)).length;
        if (keys.some((k) => key.includes(k))) score += 4;
        if (actionKeys.some((k) => key.includes(k))) score += 3;
        if (score > 0) candidates.push({ codeRef: `${cls.repoFile}: ${cls.name}`, score });
      }
      // страницы фронтенда: имя файла — самый надёжный признак окна
      for (const [file] of code.index) {
        if (!/pages?\//i.test(file)) continue;
        const key = baseIdent(file);
        if (keys.some((k) => key.includes(k))) candidates.push({ codeRef: `${file}: компонент окна`, score: 5 });
        else if (actionKeys.some((k) => key.includes(k))) candidates.push({ codeRef: `${file}: компонент окна`, score: 4 });
      }
    }

    if (el.kind === 'ENTITY') {
      const entityKey = identKey(translit(el.title));
      for (const m of code.models) {
        const name = normalize(m.name);
        const key = identKey(m.name);
        let score = name === normalize(el.title) ? 4 : name.includes(normalize(el.title)) ? 2 : 0;
        if (key === entityKey) score += 4;
        const codeFields = m.fields.map((f) => normalize(f.name));
        score += el.fields.filter((f) => codeFields.includes(normalize(f))).length * 0.5;
        if (score > 0) candidates.push({ codeRef: `${m.repoFile}: ${m.name}`, score });
      }
      for (const [file] of code.index) {
        if (!/domain|models?|entities/i.test(file)) continue;
        if (entityKey && identKey(file).includes(entityKey)) candidates.push({ codeRef: `${file}: файл сущности`, score: 4 });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const top = candidates[0] ?? null;
    return {
      elementKind: el.kind,
      elementId: el.id,
      elementTitle: el.title,
      requirement: el.requirement,
      codeRef: top?.codeRef ?? null,
      score: top?.score ?? 0,
      status: (top ? 'SUGGESTED' : 'NOT_FOUND') as LinkStatus,
      candidates: candidates.slice(0, 8),
    };
  });
}

export interface EvaluatedElement {
  elementKind: ElementKind;
  elementId: number;
  elementTitle: string;
  requirement: string;
  status: ElementStatus;
  compliancePercentage: number;
  codeRef: string | null;
  discrepancyDetails: string;
}

/** Сравнение кода с моделью по подтверждённым парам (п. 1.12). */
export function evaluatePairs(
  elements: ModelElement[],
  links: { element_kind: ElementKind; element_id: number; code_ref: string | null; status: LinkStatus }[],
  code: CodeAnalysis,
): EvaluatedElement[] {
  const byKey = new Map(links.map((l) => [`${l.element_kind}:${l.element_id}`, l]));

  return elements.map((el) => {
    const link = byKey.get(`${el.kind}:${el.id}`);
    const codeRef = link?.code_ref ?? null;

    // переходы проверяются по дереву разбора: маршрут целевого окна + вызов навигации в исходном окне
    if (el.kind === 'TRANSITION' && code.ast?.typescript && el.fromWindowId && el.toWindowId) {
      const res = evaluateTransitionByAst(el, byKey, code);
      if (res) return res;
    }
    if (!link || link.status === 'NOT_FOUND' || !codeRef) {
      return {
        elementKind: el.kind,
        elementId: el.id,
        elementTitle: el.title,
        requirement: el.requirement,
        status: 'NOT_IMPLEMENTED',
        compliancePercentage: 0,
        codeRef: null,
        discrepancyDetails: `В коде не найден элемент, реализующий требование: ${el.title}`,
      };
    }

    const [filePart, symbolPart] = codeRef.split(':').map((s) => s.trim());
    const content = (filePart && code.index.get(filePart)) || '';
    const missing: string[] = [];
    let checked = 0;
    let matched = 0;

    const astModel =
      el.kind === 'ENTITY' && code.ast?.python
        ? code.models.find((m) => m.repoFile === filePart && m.name === symbolPart && m.repoFile.endsWith('.py'))
        : undefined;
    if (el.kind === 'ENTITY' && astModel) {
      // поля сущности ищутся среди полей класса модели, а не по тексту всего файла
      const have = new Set(astModel.fields.map((f) => f.name.toLowerCase()));
      for (const field of el.fields) {
        checked += 1;
        if (have.has(field.toLowerCase())) matched += 1;
        else missing.push(field);
      }
    } else if (el.kind === 'ENTITY') {
      for (const field of el.fields) {
        checked += 1;
        const camelField = field.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
        if (new RegExp(`\\b${escapeRx(field)}\\b`, 'i').test(content) || new RegExp(`\\b${escapeRx(camelField)}\\b`, 'i').test(content)) {
          matched += 1;
        } else {
          missing.push(field);
        }
      }
    } else if (el.kind === 'USE_CASE') {
      const body = symbolPart ? extractSymbol(content, symbolPart) : content;
      const isStub =
        /throw\s+new\s+Error\([^)]*(не\s+реализован|not\s+implemented)/i.test(body) ||
        (/void\s+data\s*;/.test(body) && !/return\s+\{/.test(body));
      if (isStub) {
        return {
          elementKind: el.kind,
          elementId: el.id,
          elementTitle: el.title,
          requirement: el.requirement,
          status: 'DISCREPANCY',
          compliancePercentage: 20,
          codeRef,
          discrepancyDetails: `Метод ${symbolPart} содержит заглушку и не реализует бизнес-правила прецедента.`,
        };
      }
      const rules = extractBusinessRules(el.requirement);
      for (const rule of rules) {
        checked += 1;
        const rx = new RegExp(rule.pattern, 'i');
        if (rx.test(body)) matched += 1;
        else missing.push(rule.text);
      }
      checked += 1;
      matched += 1;
      if (checked === 0) checked = 1;
    } else if (el.kind === 'WINDOW') {
      // компонент окна найден: проверяем, что он отдаёт разметку окна
      checked = 1;
      if (/export\s+default|export\s+(?:function|const)|function\s+\w+\s*\(|=>\s*[<(]|return\s*\(/i.test(content)) matched = 1;
      else missing.push(`компонент окна «${el.title}»`);
    } else {
      // переход: компонент целевого окна существует и вызывается из исходного окна
      const [fromName, toName] = el.title.split('→').map((s) => s.trim());
      const files = [...code.index.keys()];
      const sourceFile = bestFileMatch(files, ruKeys(fromName ?? ''));
      const sourceContent = sourceFile ? (code.index.get(sourceFile) ?? '') : '';
      // цель: по имени окна (транслит + словарь), затем по импортам исходного окна
      const targetFile =
        bestFileMatch(files, ruKeys(toName ?? el.title), sourceFile) ??
        resolveImportedFile(code, sourceContent, sourceFile);
      checked = 2;
      if (targetFile) matched += 1;
      else missing.push(`окно «${toName ?? el.title}»`);
      // действие засчитывается, если исходное окно ссылается на компонент цели
      const targetKey = targetFile ? baseIdent(targetFile) : '';
      const usesTarget =
        ruKeys(toName ?? el.title).some((k) => identKey(sourceContent).includes(k)) ||
        (targetKey !== '' && identKey(sourceContent).includes(targetKey));
      if (sourceFile && usesTarget) matched += 1;
      else missing.push(`действие «${el.requirement.split('«')[1]?.split('»')[0] ?? 'переход'}» в окне «${fromName ?? ''}»`);
    }

    const percentage = checked ? Math.round((matched / checked) * 100) : 0;
    const status: ElementStatus = percentage >= 100 ? 'MATCHED' : percentage === 0 ? 'NOT_IMPLEMENTED' : 'DISCREPANCY';
    return {
      elementKind: el.kind,
      elementId: el.id,
      elementTitle: el.title,
      requirement: el.requirement,
      status,
      compliancePercentage: percentage,
      codeRef,
      discrepancyDetails:
        status === 'MATCHED'
          ? 'Код полностью соответствует модели ТЗ.'
          : `Не выполнены требования: ${missing.slice(0, 6).join('; ')}`,
    };
  });
}

type LinkRow = { element_kind: ElementKind; element_id: number; code_ref: string | null; status: LinkStatus };

/** Файл компонента окна по связи: прямой файл либо компонент маршрута из <Route element=...>. */
function windowComponentFile(code: CodeAnalysis, link: LinkRow | undefined): string | null {
  if (!link?.code_ref || link.status === 'NOT_FOUND') return null;
  const colon = link.code_ref.indexOf(':');
  const file = (colon < 0 ? link.code_ref : link.code_ref.slice(0, colon)).trim();
  const sym = colon < 0 ? '' : link.code_ref.slice(colon + 1).trim();
  const route = sym.match(/^маршрут\s+(\S+)/)?.[1];
  if (route) return code.ast?.routeComponents.find((r) => r.route === route)?.componentFile ?? null;
  return file || null;
}

function evaluateTransitionByAst(el: ModelElement, byKey: Map<string, LinkRow>, code: CodeAnalysis): EvaluatedElement | null {
  const ast = code.ast;
  if (!ast) return null;
  const [fromName, toName] = el.title.split('→').map((s) => s.trim());
  const fromFile = windowComponentFile(code, byKey.get(`WINDOW:${el.fromWindowId}`));
  const toFile = windowComponentFile(code, byKey.get(`WINDOW:${el.toWindowId}`));
  const base = { elementKind: el.kind, elementId: el.id, elementTitle: el.title, requirement: el.requirement };
  const missingWindows = [!fromFile ? `«${fromName}»` : null, !toFile ? `«${toName}»` : null].filter(Boolean);
  if (!fromFile || !toFile) {
    return {
      ...base,
      status: 'NOT_IMPLEMENTED',
      compliancePercentage: 0,
      codeRef: null,
      discrepancyDetails: `Переход невозможен: в коде не найдено окно ${missingWindows.join(' и ')}.`,
    };
  }
  const routes = ast.routeComponents.filter((r) => r.componentFile === toFile).map((r) => r.route);
  if (routes.length === 0) {
    return {
      ...base,
      status: 'DISCREPANCY',
      compliancePercentage: 50,
      codeRef: `${fromFile}: переход`,
      discrepancyDetails: `У окна «${toName}» (${toFile}) нет маршрута, перейти на него нельзя.`,
    };
  }
  const hit = ast.navigations.find((n) => n.file === fromFile && routes.some((r) => routeMatches(r, n.target)));
  if (!hit) {
    return {
      ...base,
      status: 'DISCREPANCY',
      compliancePercentage: 50,
      codeRef: `${fromFile}: переход`,
      discrepancyDetails: `В окне «${fromName}» (${fromFile}) нет перехода на маршрут ${routes.join(', ')} окна «${toName}».`,
    };
  }
  return {
    ...base,
    status: 'MATCHED',
    compliancePercentage: 100,
    codeRef: `${fromFile}: переход на ${hit.target} (строка ${hit.line})`,
    discrepancyDetails: 'Код полностью соответствует модели ТЗ.',
  };
}

/** Эндпоинты, которых нет в ТЗ: файл не связан ни с одним подтверждённым прецедентом. */
export function findUndocumentedEndpoints(code: CodeAnalysis, links: LinkRow[]): { method: string; path: string; file: string; handler?: string }[] {
  const documented = new Set(
    links.filter((l) => l.element_kind === 'USE_CASE' && l.status === 'CONFIRMED' && l.code_ref).map((l) => l.code_ref!.split(':')[0]!.trim()),
  );
  return code.endpoints.filter((e) => !documented.has(e.repoFile)).map((e) => ({ method: e.method, path: e.path, file: e.repoFile, handler: e.handler }));
}

function escapeRx(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Файл, импортированный из исходного окна: `import OrderCard from './OrderCard'`
 * → путь `web/src/pages/OrderCard.tsx` в индексе кода. Нужен для переходов,
 * когда название окна в модели на русском, а компонент — на английском.
 */
function resolveImportedFile(code: CodeAnalysis, sourceContent: string, sourceFile: string | undefined): string | undefined {
  const specs = [...sourceContent.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]!);
  if (specs.length === 0) return undefined;
  const dir = sourceFile ? sourceFile.slice(0, sourceFile.lastIndexOf('/')) : '';
  for (const spec of specs) {
    const base = spec.replace(/^\.\.?\//, '').replace(/\.[a-z]+$/, '');
    const candidate = `${dir}/${base}`.replace(/\/+/g, '/');
    const candidateKey = identKey(candidate);
    const hit = [...code.index.keys()].find((f) => identKey(f).includes(candidateKey) || identKey(f).includes(identKey(base)));
    if (hit && hit !== sourceFile) return hit;
  }
  return undefined;
}

/** Имя компонента по пути файла: web/src/pages/OrderCard.tsx -> ordercard. */
const baseKey = baseIdent;

function extractSymbol(content: string, symbol: string): string {
  const cleanSymbol = symbol.replace(/\(\)$/, '').trim();
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((l) => new RegExp(`(class|def|function|const|interface|struct)\\s+${escapeRx(cleanSymbol)}\\b|\\b${escapeRx(cleanSymbol)}\\s*[=(]`).test(l));
  if (start < 0) return content;
  return lines.slice(start, Math.min(lines.length, start + 80)).join('\n');
}

interface BusinessRule {
  text: string;
  pattern: string;
}

/** Извлекает проверяемые бизнес-правила из текста требований прецедента. */
function extractBusinessRules(requirement: string): BusinessRule[] {
  const rules: BusinessRule[] = [];
  const text = requirement.toLowerCase();

  if (/статус/.test(text)) rules.push({ text: 'проверка статуса', pattern: 'status' });
  if (/отмен/.test(text)) rules.push({ text: 'обработка отмены', pattern: 'cancel|canceled|cancelled' });
  if (/валидац|проверк/.test(text)) rules.push({ text: 'валидация входных данных', pattern: 'valid|assert|zod|schema|parse' });
  if (/sms|уведомл/.test(text)) rules.push({ text: 'вызов сервиса уведомлений', pattern: 'sms|notify|notification|send' });
  if (/email|почт/.test(text)) rules.push({ text: 'отправка email', pattern: 'email|mail' });
  if (/ошибк|исключен/.test(text)) rules.push({ text: 'обработка исключений', pattern: 'try|catch|except|throw|raise|error' });
  if (/сохран|запис|создан/.test(text)) rules.push({ text: 'сохранение данных', pattern: 'save|insert|create|commit|persist' });
  if (/курьер/.test(text)) rules.push({ text: 'проверка курьера', pattern: 'courier' });

  return rules;
}

/** Индекс соответствия = доля элементов со статусом «Соответствует» (п. 1.12). */
export function complianceIndex(evaluated: EvaluatedElement[]): number {
  if (evaluated.length === 0) return 0;
  const matched = evaluated.filter((e) => e.status === 'MATCHED').length;
  return Math.round((matched / evaluated.length) * 10000) / 100;
}
