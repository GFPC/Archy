import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { callLlm, extractJson } from './llm.js';
import { cleanupRepo, cloneRepo } from './repo.js';

/**
 * Патч с гарантией применимости.
 * ИИ не пишет diff (в числах строк он ошибается), а возвращает новую версию файла целиком.
 * Дальше всё делает код:
 *  - файл и его содержимое берутся из репозитория, ИИ видит настоящий код;
 *  - новая версия проверяется парсером (Python ast, компилятор TypeScript);
 *  - diff строит git, поэтому он применяется к репозиторию по определению;
 *  - слишком большие изменения отклоняются.
 * При ошибке синтаксиса ИИ получает текст ошибки и одну повторную попытку.
 */

export interface PatchResult {
  patch: string | null;
  attempts: number;
  error: string | null;
  /** сколько строк файла затронуто патчем */
  changedLines: number;
}

function syntaxError(file: string, content: string): string | null {
  if (file.endsWith('.py')) {
    for (const bin of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {
      try {
        execFileSync(bin, ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: content, encoding: 'utf8', timeout: 15_000, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
        return null;
      } catch (e) {
        const stderr = String((e as { stderr?: string }).stderr ?? '');
        if (/SyntaxError|IndentationError/.test(stderr)) return stderr.trim().split('\n').slice(-3).join(' ');
      }
    }
    return null;
  }
  if (/\.(tsx?|jsx?)$/.test(file)) {
    const out = ts.transpileModule(content, {
      reportDiagnostics: true,
      fileName: file,
      compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext },
    });
    const d = out.diagnostics?.find((x) => x.category === ts.DiagnosticCategory.Error);
    return d ? ts.flattenDiagnosticMessageText(d.messageText, ' ') : null;
  }
  return null;
}

const SYSTEM = [
  'Ты исправляешь расхождение между исходным кодом и техническим заданием.',
  'Тебе дан ТОЧНЫЙ текущий код файла. Верни его новую версию ЦЕЛИКОМ с минимальными изменениями, которые устраняют расхождение.',
  'Не переписывай и не переименовывай то, что к расхождению не относится. Не выдумывай модули, которых нет в проекте.',
  'Сообщения об ошибках для пользователя пиши по-русски, как в ТЗ.',
  'Ответ строго в формате JSON: {"file":"полный текст нового файла","summary":"что изменено, одной фразой"}',
].join('\n');

/**
 * Решение по кандидату на патч: синтаксис проверен, текст файла не пустой.
 * Вынесено отдельно от работы с репозиторием и ИИ, чтобы проверяться без них.
 */
export function evaluatePatchCandidate(
  original: string,
  next: string,
  syntaxErr: string | null,
): { ok: boolean; reason: string } {
  if (!next.trim()) return { ok: false, reason: 'ответ не содержит текст файла' };
  if (syntaxErr) return { ok: false, reason: `синтаксическая ошибка: ${syntaxErr}` };
  if (next === original) return { ok: false, reason: 'изменений нет' };
  return { ok: true, reason: '' };
}

/** Патч не должен переписывать файл целиком: не больше 40 строк и 60% файла. */
export function withinChangeBudget(original: string, changed: number): boolean {
  const total = original.split('\n').length;
  return changed <= Math.max(40, total * 0.6);
}

export async function generateVerifiedPatch(opts: {
  modelId: number;
  repoUrl: string;
  branch: string;
  codeRef: string;
  title: string;
  requirement: string;
  details: string;
}): Promise<PatchResult> {
  const file = opts.codeRef.split(':')[0]!.trim();
  const key = `patch-${Date.now()}`;
  let root: string | null = null;
  try {
    root = await cloneRepo(opts.repoUrl, opts.branch, key);
    const abs = path.join(root, file);
    if (!file || !fs.existsSync(abs)) return { patch: null, attempts: 0, error: `Файл ${file || '—'} не найден в репозитории`, changedLines: 0 };
    const original = fs.readFileSync(abs, 'utf8');
    let lastError = '';
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const r = await callLlm(
        opts.modelId,
        [
          { role: 'system', content: SYSTEM },
          {
            role: 'user',
            content: [
              `Элемент ТЗ: ${opts.title}`,
              `Требование:\n${opts.requirement}`,
              `Найденное расхождение: ${opts.details}`,
              lastError ? `Предыдущая версия не прошла проверку: ${lastError}. Исправь.` : '',
              `Файл ${file}:\n${original}`,
            ].filter(Boolean).join('\n\n'),
          },
        ],
        { json: true },
      );
      const parsed = extractJson<{ file?: unknown }>(r.text);
      const next = typeof parsed?.file === 'string' ? parsed.file : '';
      if (!next.trim()) {
        lastError = 'ответ не содержит текст файла';
        continue;
      }
      const normalized = (original.endsWith('\n') && !next.endsWith('\n') ? next + '\n' : next).replace(/\r\n/g, '\n');
      const decision = evaluatePatchCandidate(original, normalized, syntaxError(file, normalized));
      if (!decision.ok) {
        lastError = decision.reason;
        continue;
      }
      fs.writeFileSync(abs, normalized, 'utf8');
      const diff = execFileSync('git', ['-c', 'core.autocrlf=false', 'diff', '--no-color', '--', file], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
      fs.writeFileSync(abs, original, 'utf8');
      const changed = diff.split('\n').filter((l) => /^[+-][^+-]/.test(l)).length;
      if (!diff.trim()) {
        lastError = 'изменений нет';
        continue;
      }
      if (!withinChangeBudget(original, changed)) {
        lastError = `слишком много изменений (${changed} строк)`;
        continue;
      }
      return { patch: diff, attempts: attempt, error: null, changedLines: changed };
    }
    return { patch: null, attempts: 2, error: lastError || 'не удалось получить корректную версию файла', changedLines: 0 };
  } finally {
    if (root) cleanupRepo(root);
  }
}
