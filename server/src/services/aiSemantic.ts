import type { CodeAnalysis } from './codeAnalysis.js';
import { callLlm, extractJson, LlmUnavailableError } from './llm.js';
import type { EvaluatedElement, ModelElement } from './verification.js';

/**
 * Смысловая проверка прецедента по коду (ИИ с контролем доказательств).
 *
 * ИИ разбивает прецедент (сценарий и альтернативные исходы) на проверяемые бизнес-требования
 * и для каждого отвечает: реализовано / не реализовано / неясно.
 * Контроль кодом:
 *  - «реализовано» принимается только с дословной цитатой, которая реально есть в файлах кода;
 *    без найденной цитаты требование считается непроверенным и в нарушения не засчитывается;
 *  - ИИ видит только связанный файл и файлы моделей данных, а не весь репозиторий;
 *  - при недоступности ИИ остаётся результат эвристической проверки.
 */

export interface SemanticStats {
  used: boolean;
  checkedElements: number;
  requirements: number;
  implemented: number;
  missing: number;
  unclear: number;
  quotesRejected: number;
  latencyMs: number;
  errors: string[];
}

interface AiRequirement {
  text?: unknown;
  verdict?: unknown;
  evidence?: unknown;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

const SYSTEM = [
  'Ты проверяешь, реализует ли исходный код прецедент из технического задания.',
  'Выдели из прецедента отдельные проверяемые бизнес-требования: правила, ограничения, проверки, изменение данных, обработку альтернативных исходов (ошибочных случаев).',
  'Шаги интерфейса («нажимает кнопку», «открывается окно») не проверяй.',
  'Предусловия (кто авторизован, какое окно открыто, что уже существует) НЕ проверяй: это условия запуска, а не поведение системы. Проверяй только то, что система делает при выполнении прецедента.',
  'Для каждого требования дай вердикт по коду:',
  '  "implemented" - код реализует требование; в поле evidence ОБЯЗАТЕЛЬНО дословная цитата из кода (одна строка, до 120 символов), подтверждающая это;',
  '  "missing" - в предоставленном коде нет реализации; evidence пустая строка;',
  '  "unclear" - по предоставленному коду определить нельзя.',
  'Не засчитывай требование как implemented по названию функции или по комментарию: нужна строка кода с самим правилом.',
  'Если правило выполняет фреймворк, это тоже реализация: проверка типов и обязательных полей (схемы Pydantic, аннотации), зависимости авторизации (Depends, декораторы доступа), ограничения БД (unique, внешние ключи). В evidence приведи строку объявления.',
  'Если в коде то же правило реализовано, но с другим кодом ошибки HTTP, чем в ТЗ (например, 400 вместо 422), это implemented.',
  'Формат ответа строго JSON: {"requirements":[{"text":"кратко, по-русски","verdict":"implemented|missing|unclear","evidence":"цитата или пустая строка"}]}',
].join('\n');

/** Репозиторные файлы, которые импортирует файл: правила часто лежат в сервисах и зависимостях, а не в обработчике. */
export function importedRepoFiles(file: string, content: string, known: string[]): string[] {
  const out: string[] = [];
  const add = (p: string | undefined) => {
    if (p && p !== file && !out.includes(p)) out.push(p);
  };
  const byModule = (modPath: string) =>
    known.find((k) => k.endsWith(`${modPath}.py`) && (k === `${modPath}.py` || k.endsWith(`/${modPath}.py`))) ??
    known.find((k) => k.endsWith(`${modPath}/__init__.py`) && (k === `${modPath}/__init__.py` || k.endsWith(`/${modPath}/__init__.py`)));
  const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';

  if (file.endsWith('.py')) {
    for (const m of content.matchAll(/^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+([^\n#]+)/gm)) {
      const level = m[1]!.length;
      const mod = m[2]!.replace(/\./g, '/');
      const names = m[3]!.replace(/[()\\]/g, ' ').split(',').map((x) => x.trim().split(/\s+/)[0]!).filter(Boolean);
      let base = mod;
      if (level > 0) {
        const parts = dir.split('/').filter(Boolean);
        const up = parts.slice(0, Math.max(0, parts.length - (level - 1)));
        base = [...up, mod].filter(Boolean).join('/');
      }
      const modFile = level > 0 ? known.find((k) => k === `${base}.py` || k === `${base}/__init__.py`) : byModule(base);
      const subs = names.map((n) => (level > 0 ? known.find((k) => k === `${base}/${n}.py`) : byModule(`${base}/${n}`)));
      // __init__.py пакета полезен, только если из него импортируют имена, а не подмодули
      if (!(modFile?.endsWith('/__init__.py') && subs.some(Boolean))) add(modFile);
      for (const sub of subs) add(sub);
    }
    for (const m of content.matchAll(/^[ \t]*import[ \t]+([\w.]+)/gm)) add(byModule(m[1]!.replace(/\./g, '/')));
  } else {
    const set = new Set(known);
    for (const m of content.matchAll(/from\s+['"](\.[^'"]*)['"]/g)) add(resolveImportPath(file, m[1]!, set));
  }
  return out;
}

function resolveImportPath(from: string, spec: string, known: Set<string>): string | undefined {
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
  const stack: string[] = [];
  for (const p of `${dir}/${spec}`.split('/').filter(Boolean)) {
    if (p === '..') stack.pop();
    else if (p !== '.') stack.push(p);
  }
  const base = stack.join('/');
  for (const ext of ['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts', '/index.js']) if (known.has(base + ext)) return base + ext;
  return undefined;
}

function sourceFor(codeRef: string, code: CodeAnalysis): { text: string; files: string[] } {
  const main = codeRef.split(':')[0]!.trim();
  const known = [...code.index.keys()];
  const files = [main];
  // файлы, которые импортирует связанный файл (сервисы, зависимости, репозитории), затем файлы моделей данных
  for (const dep of importedRepoFiles(main, code.index.get(main) ?? '', known)) if (!files.includes(dep)) files.push(dep);
  for (const m of code.models) if (!files.includes(m.repoFile)) files.push(m.repoFile);
  let text = '';
  const used: string[] = [];
  for (const f of files) {
    const body = code.index.get(f);
    if (!body) continue;
    const chunk = `### Файл ${f}\n${body.slice(0, 9000)}\n`;
    if (text.length + chunk.length > 40000) break;
    text += chunk;
    used.push(f);
  }
  return { text, files: used };
}

/**
 * Применяет вердикты ИИ к элементу, но верит только подтверждённым цитатам:
 * «implemented» без дословной цитаты из кода считается непроверенным требованием.
 * Вынесено отдельно от запроса к модели, чтобы проверяться без сети и БД.
 */
export function applySemanticVerdicts(
  ev: EvaluatedElement,
  list: unknown[],
  hay: string,
  stats: SemanticStats,
): EvaluatedElement {
  // Сравниваем по нормализованному тексту: переносы и пробелы в цитате не должны ломать проверку
  const hayNorm = squash(hay);
  const missing: string[] = [];
  let implemented = 0;
  let unverified = 0;
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as { text?: unknown; verdict?: unknown; evidence?: unknown };
    const reqText = typeof r?.text === 'string' ? r.text.trim() : '';
    if (!reqText) continue;
    stats.requirements += 1;
    const verdict = typeof r.verdict === 'string' ? r.verdict : '';
    if (verdict === 'implemented') {
      const quote = typeof r.evidence === 'string' ? squash(r.evidence) : '';
      if (quote.length >= 6 && hayNorm.includes(quote)) {
        implemented += 1;
        stats.implemented += 1;
      } else {
        // выдуманная или неточная цитата: доказательства нет, требование непроверено
        unverified += 1;
        stats.quotesRejected += 1;
      }
    } else if (verdict === 'missing') {
      missing.push(reqText);
      stats.missing += 1;
    } else {
      unverified += 1;
      stats.unclear += 1;
    }
  }
  const total = implemented + missing.length + unverified;
  if (total === 0) return ev;
  const pct = Math.round((100 * implemented) / total);
  return {
    ...ev,
    // ничего не реализовано вообще: это «не реализовано», а не частичное расхождение
    status: missing.length === 0 ? 'MATCHED' : implemented === 0 && unverified === 0 ? 'NOT_IMPLEMENTED' : 'DISCREPANCY',
    compliancePercentage: missing.length === 0 ? Math.max(pct, 100 - unverified * 10) : pct,
    discrepancyDetails:
      missing.length === 0
        ? unverified
          ? `Требования реализованы, не подтверждено цитатой: ${unverified}.`
          : 'Код полностью соответствует модели ТЗ.'
        : `Не найдена реализация: ${missing.join('; ')}.${unverified ? ` Не подтверждено цитатой: ${unverified}.` : ''}`,
  };
}

export async function semanticCheck(
  modelId: number,
  elements: ModelElement[],
  evaluated: EvaluatedElement[],
  code: CodeAnalysis,
): Promise<{ evaluated: EvaluatedElement[]; stats: SemanticStats }> {
  const stats: SemanticStats = {
    used: false,
    checkedElements: 0,
    requirements: 0,
    implemented: 0,
    missing: 0,
    unclear: 0,
    quotesRejected: 0,
    latencyMs: 0,
    errors: [],
  };
  const byKey = new Map(elements.map((e) => [`${e.kind}:${e.id}`, e]));
  const checkOne = async (ev: EvaluatedElement): Promise<EvaluatedElement> => {
    const el = byKey.get(`${ev.elementKind}:${ev.elementId}`);
    if (!el || el.kind !== 'USE_CASE' || !ev.codeRef || ev.status === 'NOT_IMPLEMENTED') {
      return ev;
    }
    const src = sourceFor(ev.codeRef, code);
    if (!src.text) {
      return ev;
    }
    let text: string;
    try {
      const r = await callLlm(
        modelId,
        [
          { role: 'system', content: SYSTEM },
          {
            role: 'user',
            content: `Прецедент: ${el.title}\n${el.requirement}\n${el.alternatives ? `Альтернативные исходы:\n${el.alternatives}\n` : ''}\nКод:\n${src.text}`,
          },
        ],
        { json: true },
      );
      text = r.text;
      stats.used = true;
      stats.latencyMs += r.latencyMs;
    } catch (e) {
      stats.errors.push(e instanceof LlmUnavailableError ? e.message : e instanceof Error ? e.message : 'Ошибка ИИ');
      return ev;
    }
    const parsed = extractJson<{ requirements?: AiRequirement[] } | AiRequirement[]>(text);
    const list = Array.isArray(parsed) ? parsed : parsed?.requirements;
    if (!Array.isArray(list) || list.length === 0) {
      stats.errors.push(`${el.title}: ответ ИИ не удалось разобрать`);
      return ev;
    }

    const hay = squash(src.files.map((f) => code.index.get(f) ?? '').join('\n'));
    const verdict = applySemanticVerdicts(ev, list, hay, stats);
    stats.checkedElements += 1;
    return verdict;
  };

  // запросы к модели идут параллельно (по 4), порядок результата сохраняется
  const out: EvaluatedElement[] = new Array(evaluated.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, evaluated.length) }, async () => {
      while (next < evaluated.length) {
        const i = next++;
        out[i] = await checkOne(evaluated[i]!);
      }
    }),
  );
  return { evaluated: out, stats };
}
