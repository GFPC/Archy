import type { RepoFile } from './repo.js';

export interface CodeEndpoint {
  path: string;
  method: string;
  repoFile: string;
  framework: string;
  handler?: string;
  line: number;
}

export interface CodeClass {
  name: string;
  repoFile: string;
  line: number;
  kind: 'class' | 'interface' | 'struct' | 'component' | 'function';
  methods: { name: string; line: number; body: string }[];
  fields: string[];
  /** краткая сводка парсера: эндпоинт, коды ошибок и т.п. */
  note?: string;
}

export interface CodeRoute {
  route: string;
  repoFile: string;
  line: number;
  framework: string;
}

export interface CodeModel {
  name: string;
  repoFile: string;
  line: number;
  fields: { name: string; nullable: boolean; type?: string }[];
}

export interface CodeAnalysis {
  files: number;
  languages: string[];
  endpoints: CodeEndpoint[];
  classes: CodeClass[];
  routes: CodeRoute[];
  models: CodeModel[];
  /** текстовый индекс файлов: путь -> содержимое (для поиска фрагментов) */
  index: Map<string, string>;
  /** данные детерминированных парсеров (Python ast, TypeScript compiler API) */
  ast?: import('./astAnalysis.js').AstInfo;
}

const LANG_BY_EXT: Record<string, string> = {
  '.py': 'Python',
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.go': 'Go',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.cs': 'C#',
  '.php': 'PHP',
  '.rb': 'Ruby',
  '.rs': 'Rust',
  '.vue': 'Vue',
  '.svelte': 'Svelte',
};

export const SUPPORTED_EXTENSIONS = new Set(Object.keys(LANG_BY_EXT));

/** Статический разбор кода: эндпоинты, классы, маршруты, модели (п. 1.10). */
export function analyzeCode(files: RepoFile[]): CodeAnalysis {
  const endpoints: CodeEndpoint[] = [];
  const classes: CodeClass[] = [];
  const routes: CodeRoute[] = [];
  const models: CodeModel[] = [];
  const index = new Map<string, string>();
  const languages = new Set<string>();

  for (const file of files) {
    const lang = LANG_BY_EXT[file.ext];
    if (lang) languages.add(lang);
    index.set(file.path, file.content);
    const lines = file.content.split(/\r\n|\r|\n/);

    lines.forEach((line, i) => {
      const lineNo = i + 1;

      // --- Python: FastAPI / Flask
      let m =
        line.match(/@(app|router|api|bp)\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/i) ??
        line.match(/@\w+\.route\(\s*['"]([^'"]+)['"](?:.*methods\s*=\s*\[([^\]]*)\])?/i);
      if (m) {
        // methods=["POST", "PUT"] — берём первый метод списка
        const method = ((m[2] ?? '').match(/[A-Za-z]+/)?.[0] ?? 'get').toUpperCase();
        endpoints.push({
          path: m[3] ?? m[1]!,
          method: toHttpMethod(method),
          repoFile: file.path,
          framework: 'FastAPI/Flask',
          line: lineNo,
          handler: findNextDef(lines, i),
        });
        return;
      }

      // --- Express / Node
      m = line.match(/\b(?:app|router|server|api)\.(get|post|put|patch|delete|all)\(\s*['"`]([^'"`]+)['"`]/i);
      if (m) {
        endpoints.push({
          path: m[2]!,
          method: toHttpMethod(m[1]!.toUpperCase()),
          repoFile: file.path,
          framework: 'Express',
          line: lineNo,
          handler: findNextArrow(lines, i),
        });
        return;
      }

      // --- NestJS декораторы
      m = line.match(/@(Get|Post|Put|Patch|Delete)\(\s*['"]?([^'")]*)['"]?\s*\)/);
      if (m) {
        endpoints.push({
          path: m[2]! || '/',
          method: toHttpMethod(m[1]!.toUpperCase()),
          repoFile: file.path,
          framework: 'NestJS',
          line: lineNo,
        });
        return;
      }

      // --- Go (gin/echo/chi)
      m = line.match(/\b(?:r|router|e|g|api|group)\.(GET|POST|PUT|PATCH|DELETE)\(\s*"([^"]+)"/);
      if (m) {
        endpoints.push({
          path: m[2]!,
          method: toHttpMethod(m[1]!),
          repoFile: file.path,
          framework: 'Go router',
          line: lineNo,
        });
        return;
      }

      // --- Spring
      m = line.match(/@(Get|Post|Put|Patch|Delete|Request)Mapping\(\s*(?:value\s*=\s*)?"([^"]*)"/);
      if (m) {
        endpoints.push({
          path: m[2]! || '/',
          method: m[1] === 'Request' ? 'GET' : toHttpMethod(m[1]!.toUpperCase()),
          repoFile: file.path,
          framework: 'Spring',
          line: lineNo,
        });
        return;
      }

      // --- фронтенд-маршруты
      m = line.match(/<Route\s+[^>]*path=["']([^"']+)["']/);
      if (m) {
        routes.push({ route: m[1]!, repoFile: file.path, line: lineNo, framework: 'React Router' });
        return;
      }
      m = line.match(/\bpath\s*:\s*['"]([^'"]+)['"]/);
      if (m && /(rout|path|menu)/i.test(line)) {
        routes.push({ route: m[1]!, repoFile: file.path, line: lineNo, framework: 'router config' });
        return;
      }
      m = line.match(/^\s*['"]?(\/[a-zA-Z0-9_\-/]*)['"]?\s*:/);
      if (m && /routes?(\.|\s*=|:)/i.test(file.content.slice(Math.max(0, file.content.indexOf(line) - 300), file.content.indexOf(line) + 80))) {
        routes.push({ route: m[1]!, repoFile: file.path, line: lineNo, framework: 'route map' });
      }
    });

    // --- классы / структуры / экспортируемые функции
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const fnMatch =
        line.match(/^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/) ??
        line.match(/^\s*export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/) ??
        line.match(/^def\s+([A-Za-z_]\w*)\s*\(/);
      if (fnMatch) {
        const { methods, fields, endLine } = parseClassBody(lines, i);
        classes.push({
          name: fnMatch[1]!,
          repoFile: file.path,
          line: i + 1,
          kind: 'function',
          methods,
          fields,
        });
        i = Math.max(i, Math.min(endLine, i + 40));
        continue;
      }
      const classMatch =
        line.match(/^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/) ??
        line.match(/^type\s+([A-Za-z_]\w*)\s+struct\b/) ??
        line.match(/^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/) ??
        line.match(/^\s*(?:@dataclass\s*)?class\s+([A-Za-z_]\w*)/);
      if (classMatch) {
        const { methods, fields, endLine } = parseClassBody(lines, i);
        classes.push({
          name: classMatch[1]!,
          repoFile: file.path,
          line: i + 1,
          kind: /interface/.test(line) ? 'interface' : /struct/.test(line) ? 'struct' : 'class',
          methods,
          fields,
        });
        i = Math.max(i, endLine);
      }
    }

    // --- модели данных (pydantic / dataclass / typescript interface / sqlalchemy)
    const modelRegexes = [
      /class\s+([A-Za-z_]\w*)\s*\(\s*(?:BaseModel|Base|db\.Model|models\.Model|Schema)\s*\)/g,
      /(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)\s*\{/g,
      /CREATE\s+TABLE\s+`?(\w+)`?/gi,
    ];
    for (const rx of modelRegexes) {
      let mm: RegExpExecArray | null;
      while ((mm = rx.exec(file.content))) {
        const name = mm[1]!;
        const startLine = file.content.slice(0, mm.index).split(/\r?\n/).length;
        const { fields } = parseClassBody(lines, startLine - 1);
        models.push({
          name,
          repoFile: file.path,
          line: startLine,
          fields: fields.map((f) => ({ name: f.replace(/[?:].*$/, '').trim(), nullable: /\?|Optional/.test(f) })),
        });
      }
    }
  }

  // Удаляем дубли моделей
  const seen = new Set<string>();
  const uniqueModels = models.filter((m) => {
    const key = `${m.name}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return {
    files: files.length,
    languages: [...languages],
    endpoints,
    classes,
    routes,
    models: uniqueModels,
    index,
  };
}

function toHttpMethod(m: string): string {
  const up = m.toUpperCase();
  return up === 'ALL' ? 'GET' : up;
}

function findNextDef(lines: string[], from: number): string | undefined {
  for (let i = from + 1; i < Math.min(lines.length, from + 6); i += 1) {
    const m = lines[i]!.match(/(?:async\s+)?def\s+(\w+)/);
    if (m) return m[1];
  }
  return undefined;
}

function findNextArrow(lines: string[], from: number): string | undefined {
  for (let i = from; i < Math.min(lines.length, from + 6); i += 1) {
    const m = lines[i]!.match(/(?:function\s+(\w+)|(\w+)\s*[:=]\s*(?:async\s*)?\()/);
    if (m) return m[1] ?? m[2];
  }
  return undefined;
}

function parseClassBody(lines: string[], startIndex: number): { methods: { name: string; line: number; body: string }[]; fields: string[]; endLine: number } {
  const methods: { name: string; line: number; body: string }[] = [];
  const fields: string[] = [];
  let depth = 0;
  let opened = false;
  let endLine = startIndex;

  for (let i = startIndex; i < Math.min(lines.length, startIndex + 200); i += 1) {
    const line = lines[i]!;
    for (const ch of line) {
      if (ch === '{') {
        depth += 1;
        opened = true;
      } else if (ch === '}') depth -= 1;
    }
    endLine = i;
    if (opened && depth <= 0) break;

    if (i === startIndex) continue;
    const body = line.trim();
    if (!body || body.startsWith('//') || body.startsWith('*') || body.startsWith('/*') || body.startsWith('#')) continue;

    // поля (сохраняем «?» — по нему определяется nullable в моделях)
    const fieldMatch = body.match(
      /^(?:public\s+|private\s+|protected\s+|readonly\s+)?([A-Za-z_$][\w$]*)\s*(\?)?\s*[:=]\s*([^;{]+)/,
    );
    if (fieldMatch && !/\(/.test(body)) {
      const optional = fieldMatch[2] === '?' || /Optional\s*\[/.test(fieldMatch[3] ?? '');
      fields.push(`${fieldMatch[1]}${optional ? '?' : ''}`);
    }

    // методы/функции
    const methodMatch =
      body.match(/^(?:public\s+|private\s+|protected\s+|static\s+|async\s+)*(?:function\s+)?([A-Za-z_$][\w$]*)\s*\(/) ??
      body.match(/^(?:async\s+)?def\s+(\w+)\s*\(/);
    if (methodMatch && !['if', 'for', 'while', 'switch', 'return', 'catch'].includes(methodMatch[1]!)) {
      const signature = body.slice(0, 200);
      methods.push({ name: methodMatch[1]!, line: i + 1, body: signature });
    }
  }

  return { methods, fields, endLine };
}

/** Генерация диаграммы классов кода в формате PlantUML (п. 1.12). */
export function buildClassDiagram(
  classes: CodeClass[],
  classStatus: Map<string, 'MATCHED' | 'DISCREPANCY' | 'NOT_IMPLEMENTED'>,
): string {
  const colors: Record<string, string> = {
    MATCHED: '#d1fae5',
    DISCREPANCY: '#fef3c7',
    NOT_IMPLEMENTED: '#fee2e2',
  };
  const lines = ['@startuml', 'skinparam classAttributeIconSize 0'];

  // показываем классы, у которых есть статус соответствия, и значимые элементы архитектуры
  const interesting = classes.filter(
    (c) =>
      classStatus.has(c.name) ||
      /UseCase|Service|Controller|Repository|Dto|Model|Entity|Gateway|Handler|Page|Form|Screen/i.test(c.name) ||
      /use-?cases?\//i.test(c.repoFile) ||
      /pages?\//i.test(c.repoFile),
  );

  const shown = interesting.slice(0, 40);
  const names = new Set(shown.map((c) => c.name));

  for (const c of shown) {
    const suffix = classStatus.get(c.name) ? ` ${colors[classStatus.get(c.name)!]}` : '';
    const keyword = c.kind === 'interface' ? 'interface' : c.kind === 'function' ? 'class' : 'class';
    lines.push(`${keyword} ${c.name}${suffix} {`);
    for (const f of c.fields.slice(0, 5)) lines.push(`  ${f}`);
    for (const m of c.methods.slice(0, 5)) lines.push(`  ${m.name}()`);
    lines.push('}');
  }

  // связи: A зависит от B, если B упомянут в теле методов A
  for (const c of shown) {
    const body = `${c.methods.map((m) => m.body).join(' ')} ${c.fields.join(' ')}`;
    for (const other of names) {
      if (other !== c.name && new RegExp(`\\b${other}\\b`).test(body)) lines.push(`${c.name} --> ${other}`);
    }
  }

  lines.push('@enduml');
  return lines.join('\n');
}
