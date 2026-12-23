import type { CodeAnalysis } from './codeAnalysis.js';
import { callLlm, extractJson, LlmUnavailableError } from './llm.js';
import type { ModelElement, Suggestion } from './verification.js';
import type { ElementKind, LinkStatus } from '../types.js';

/**
 * ИИ-линковка «элемент модели ТЗ ↔ элемент кода».
 *
 * Схема «ИИ предлагает, код проверяет, человек подтверждает»:
 *  - эвристики (suggestPairs) дают кандидатов, из каталога символов кода ИИ выбирает подходящий;
 *  - ИИ отвечает идентификаторами из закрытого каталога, всё остальное отбрасывается кодом;
 *  - выбор обязан подходить по типу (прецедент -> класс/метод/эндпоинт, окно -> маршрут/страница, сущность -> модель);
 *  - при сбое ИИ остаются эвристики, верификация не ломается.
 */

export type SymbolKind = 'class' | 'method' | 'endpoint' | 'route' | 'model' | 'file';

export interface CatalogSymbol {
  id: string;
  ref: string;
  kind: SymbolKind;
  info: string;
}

export interface AiLinkStats {
  used: boolean;
  model: string | null;
  elements: number;
  symbols: number;
  answered: number;
  accepted: number;
  agreedWithHeuristic: number;
  overrodeHeuristic: number;
  keptHeuristicAfterNull: number;
  noLink: number;
  rejectedUnknownSymbol: number;
  rejectedKindMismatch: number;
  rejectedBadAnswer: number;
  unanswered: number;
  latencyMs: number;
  error: string | null;
}

export interface AiSuggestion extends Suggestion {
  source: 'ai' | 'heuristic' | 'both';
  aiConfidence: number | null;
  aiReason: string | null;
}

const KIND_OF_ELEMENT: Record<ElementKind, SymbolKind[]> = {
  USE_CASE: ['class', 'method', 'endpoint', 'file'],
  WINDOW: ['route', 'class', 'file'],
  TRANSITION: ['route', 'class', 'file'],
  ENTITY: ['model', 'class', 'file'],
};

/** Тип символа по ссылке, как её формируют эвристики и каталог. */
export function symbolKindOfRef(ref: string): SymbolKind {
  const symbol = ref.slice(ref.indexOf(':') + 1).trim();
  if (/^маршрут\s/.test(symbol)) return 'route';
  if (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s/.test(symbol)) return 'endpoint';
  if (/^(файл прецедента|файл сущности|компонент окна)$/.test(symbol)) return 'file';
  if (/\(\)$/.test(symbol)) return 'method';
  return 'class';
}

export function buildCatalogue(
  code: CodeAnalysis,
  suggestions: Suggestion[],
  limit = 220,
): CatalogSymbol[] {
  const seen = new Map<string, CatalogSymbol>();
  const add = (ref: string, kind: SymbolKind, info: string) => {
    if (seen.has(ref)) return;
    seen.set(ref, { id: `S${seen.size + 1}`, ref, kind, info });
  };

  // кандидаты эвристик попадают в каталог всегда
  for (const s of suggestions) {
    for (const c of s.candidates) add(c.codeRef, symbolKindOfRef(c.codeRef), '');
  }
  // каталог строится по приоритету: сначала символы, которые чаще всего реализуют элементы ТЗ
  // (обработчики эндпоинтов, маршруты, компоненты), затем остальные классы и модели, пока не заполнен лимит
  const room = () => seen.size < limit;
  const classInfo = (c: (typeof code.classes)[number]) =>
    c.note ? `${c.kind}; ${c.note}` : `${c.kind}; методы: ${c.methods.map((m) => m.name).slice(0, 8).join(', ') || '-'}; поля: ${c.fields.slice(0, 6).join(', ') || '-'}`;
  const priority = code.classes.filter((c) => c.kind === 'function' || c.kind === 'component');
  for (const c of priority) if (room()) add(`${c.repoFile}: ${c.name}`, 'class', classInfo(c));
  for (const e of code.endpoints) if (room()) add(`${e.repoFile}: ${e.method} ${e.path}`, 'endpoint', e.handler ? `обработчик ${e.handler}` : '');
  for (const r of code.routes) if (room()) add(`${r.repoFile}: маршрут ${r.route}`, 'route', r.framework);
  for (const c of code.classes) if (room() && c.kind !== 'function' && c.kind !== 'component') add(`${c.repoFile}: ${c.name}`, 'class', classInfo(c));
  for (const m of code.models) if (room()) add(`${m.repoFile}: ${m.name}`, 'model', `поля: ${m.fields.map((f) => f.name).slice(0, 10).join(', ')}`);
  // дополняем подписи у символов, которые пришли только как кандидаты
  for (const sym of seen.values()) {
    if (sym.info) continue;
    const [file, name] = [sym.ref.slice(0, sym.ref.indexOf(':')), sym.ref.slice(sym.ref.indexOf(':') + 1).trim().replace(/\(\)$/, '')];
    const cls = code.classes.find((c) => c.repoFile === file && c.name === name);
    if (cls) sym.info = cls.note ? `${cls.kind}; ${cls.note}` : `${cls.kind}; методы: ${cls.methods.map((m) => m.name).slice(0, 8).join(', ') || '-'}`;
    else {
      const m = code.models.find((x) => x.repoFile === file && x.name === name);
      if (m) sym.info = `поля: ${m.fields.map((f) => f.name).slice(0, 10).join(', ')}`;
    }
  }
  return [...seen.values()];
}

const SYSTEM = [
  'Ты помогаешь связать элементы технического задания с элементами исходного кода.',
  'Тебе даны элементы ТЗ (E1, E2, ...) и каталог символов кода (S1, S2, ...).',
  'Для каждого элемента выбери ОДИН символ из каталога, который его реализует, либо null, если подходящего нет.',
  'Выбирай только идентификаторы из каталога, придумывать новые нельзя.',
  'Название на русском может не совпадать с английскими именами в коде: оценивай смысл, а не буквы.',
  'Не выбирай символ только потому, что он единственный: если он по смыслу не подходит, верни null.',
  'Ответ строго в формате JSON без пояснений вне JSON:',
  '{"links":[{"el":"E1","sym":"S3","confidence":0.9,"reason":"до 15 слов по-русски"}, ...]}',
].join('\n');

function describeElement(el: ModelElement, id: string): string {
  const req = el.requirement.replace(/\s+/g, ' ').slice(0, 320);
  return `${id} [${el.kind}] ${el.title}. Требование: ${req || '-'}`;
}

export async function refineWithAi(
  modelId: number,
  elements: ModelElement[],
  suggestions: Suggestion[],
  code: CodeAnalysis,
): Promise<{ suggestions: AiSuggestion[]; stats: AiLinkStats; catalogue: CatalogSymbol[] }> {
  const base: AiSuggestion[] = suggestions.map((s) => ({ ...s, source: 'heuristic', aiConfidence: null, aiReason: null }));
  const stats: AiLinkStats = {
    used: false,
    model: null,
    elements: elements.length,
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
  };
  const catalogue = buildCatalogue(code, suggestions);
  stats.symbols = catalogue.length;
  if (catalogue.length === 0 || elements.length === 0) return { suggestions: base, stats, catalogue };

  const lines = elements.map((el, i) => describeElement(el, `E${i + 1}`));
  const symLines = catalogue.map((s) => `${s.id} [${s.kind}] ${s.ref}${s.info ? ` | ${s.info}` : ''}`);

  let text: string;
  try {
    const result = await callLlm(
      modelId,
      [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `Элементы ТЗ:\n${lines.join('\n')}\n\nКаталог кода:\n${symLines.join('\n')}` },
      ],
      { json: true },
    );
    text = result.text;
    stats.used = true;
    stats.model = `${result.provider} / ${result.model}`;
    stats.latencyMs = result.latencyMs;
  } catch (e) {
    stats.error = e instanceof LlmUnavailableError ? e.message : e instanceof Error ? e.message : 'Ошибка ИИ';
    return { suggestions: base, stats, catalogue };
  }

  const parsed = extractJson<{ links?: unknown } | unknown[]>(text);
  const list = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { links?: unknown } | null)?.links) ? ((parsed as { links: unknown[] }).links) : null;
  if (!list) {
    stats.error = 'Ответ ИИ не удалось разобрать';
    stats.rejectedBadAnswer = elements.length;
    return { suggestions: base, stats, catalogue };
  }

  applyAiLinks(elements, base, catalogue, list, stats);
  return { suggestions: base, stats, catalogue };
}

/**
 * Применяет ответ ИИ к предложениям эвристик. Всё, что не из каталога
 * или не того типа, отбрасывается — ИИ не может выдумать символ.
 * Вынесено отдельно от запроса к модели, чтобы проверяться без сети и БД.
 */
export function applyAiLinks(
  elements: ModelElement[],
  base: AiSuggestion[],
  catalogue: CatalogSymbol[],
  list: unknown[],
  stats: AiLinkStats,
): AiSuggestion[] {
  const elId = new Map<string, number>();
  elements.forEach((_, i) => elId.set(`E${i + 1}`, i));
  const bySymId = new Map(catalogue.map((s) => [s.id, s]));

  const answered = new Set<number>();
  for (const raw of list) {
    // Ответ ИИ — недоверенные данные: null и примитивы должны отбрасываться, а не ронять разбор
    if (!raw || typeof raw !== 'object') {
      stats.rejectedBadAnswer += 1;
      continue;
    }
    const a = raw as { el?: unknown; sym?: unknown; confidence?: unknown; reason?: unknown };
    const idx = typeof a.el === 'string' ? elId.get(a.el.trim()) : undefined;
    if (idx === undefined || answered.has(idx)) {
      stats.rejectedBadAnswer += 1;
      continue;
    }
    answered.add(idx);
    stats.answered += 1;
    const sug = base[idx]!;
    const el = elements[idx]!;
    const confidence = Math.min(1, Math.max(0, Number(a.confidence) || 0));
    const reason = typeof a.reason === 'string' ? a.reason.trim().slice(0, 200) : '';
    const heuristic = sug.codeRef;

    if (a.sym === null || a.sym === undefined || a.sym === 'null') {
      stats.noLink += 1;
      // эвристика остаётся, только если она уверена сама
      if (heuristic && sug.score >= 5) {
        stats.keptHeuristicAfterNull += 1;
        sug.aiReason = reason || 'ИИ не нашёл подходящего элемента';
        sug.aiConfidence = confidence;
      } else {
        sug.codeRef = null;
        sug.status = 'NOT_FOUND' as LinkStatus;
        sug.source = 'ai';
        sug.aiReason = reason || 'ИИ не нашёл подходящего элемента';
        sug.aiConfidence = confidence;
      }
      continue;
    }
    const sym = typeof a.sym === 'string' ? bySymId.get(a.sym.trim()) : undefined;
    if (!sym) {
      stats.rejectedUnknownSymbol += 1;
      continue;
    }
    if (!KIND_OF_ELEMENT[el.kind].includes(sym.kind)) {
      stats.rejectedKindMismatch += 1;
      continue;
    }
    stats.accepted += 1;
    sug.aiConfidence = confidence;
    sug.aiReason = reason;
    if (heuristic === sym.ref) {
      stats.agreedWithHeuristic += 1;
      sug.source = 'both';
    } else {
      if (confidence < 0.5 && heuristic) {
        // ИИ сомневается, эвристика есть: оставляем эвристику
        sug.aiReason = `${reason} (уверенность ИИ низкая, оставлен вариант эвристики)`;
        continue;
      }
      stats.overrodeHeuristic += 1;
      sug.source = 'ai';
      sug.codeRef = sym.ref;
      sug.status = 'SUGGESTED';
      sug.candidates = [{ codeRef: sym.ref, score: sug.score }, ...sug.candidates.filter((c) => c.codeRef !== sym.ref)].slice(0, 8);
    }
  }
  stats.unanswered = elements.length - answered.size;
  return base;
}
