import { json } from '../db.js';
import type { AltScenario, EntityField } from '../types.js';

export interface ScaffoldProject {
  id: number;
  name: string;
  description: string | null;
  arch_pattern: string;
  backend_stack: string;
  frontend_stack: string;
}

export interface ScaffoldUseCase {
  id: number;
  code: string;
  title: string;
  actor: string;
  preconditions: string | null;
  main_scenario: string | null;
  postcondition: string | null;
  alt_scenarios: unknown;
  input_fields: unknown;
  output_fields: unknown;
}

export interface ScaffoldEntity {
  name: string;
  description: string | null;
  fields: unknown;
}

export interface GeneratedFile {
  path: string;
  name: string;
  language: string;
  content: string;
  size: number;
}

// ---------- утилиты имён ----------
export const pascal = (s: string) =>
  s
    .replace(/[^a-zA-Zа-яА-ЯёЁ0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join('') || 'Item';

const camel = (s: string) => {
  const p = pascal(s);
  return p[0]!.toLowerCase() + p.slice(1);
};

const kebab = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Zа-яА-ЯёЁ0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase() || 'item';

const translitMap: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export const translit = (s: string) =>
  s
    .split('')
    .map((ch) => {
      const low = ch.toLowerCase();
      if (translitMap[low] !== undefined) {
        const t = translitMap[low]!;
        return ch === low ? t : t[0]!.toUpperCase() + t.slice(1);
      }
      return ch;
    })
    .join('');

const slug = (s: string) => kebab(translit(s));
const pascalSlug = (s: string) => pascal(translit(s));

function file(path: string, language: string, content: string): GeneratedFile {
  const name = path.split('/').pop() ?? path;
  const normalized = content.replace(/\r\n/g, '\n');
  return { path, name, language, content: normalized, size: Buffer.byteLength(normalized, 'utf8') };
}

// ---------- каркас backend (офлайн-генератор) ----------
function mapBackendType(type: string): string {
  const t = type.toLowerCase();
  if (t.includes('uuid')) return 'string';
  if (t.includes('int') || t.includes('number') || t.includes('decimal') || t.includes('float')) return 'number';
  if (t.includes('bool')) return 'boolean';
  if (t.includes('date') || t.includes('time')) return 'string';
  if (t.includes('enum') || t.includes('string') || t.includes('text') || t.includes('varchar')) return 'string';
  if (t.includes('ссылк') || t.includes('reference')) return 'string';
  return 'string';
}

function isRefField(f: EntityField) {
  return /ссылк|reference/i.test(f.type);
}

export function generateBackendSkeleton(project: ScaffoldProject, useCases: ScaffoldUseCase[], entities: ScaffoldEntity[]): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  const name = slug(project.name);

  files.push(
    file(
      'README.md',
      'markdown',
      `# ${project.name}

${project.description ?? 'Каркас проекта, сгенерированный системой Archy по модели ТЗ.'}

- Архитектурный шаблон: \`${project.arch_pattern}\`
- Бэкенд: ${project.backend_stack}
- Фронтенд: ${project.frontend_stack}

## Структура

\`\`\`
backend/
  src/
    domain/          # сущности модели данных (п. 1.7)
    use-cases/       # прецеденты модели ТЗ (п. 1.4)
    dto/             # схемы валидации входных/выходных данных
frontend/
  src/pages/         # окна модели ТЗ (п. 1.5)
\`\`\`

## Запуск

\`\`\`bash
npm install
npm run dev
\`\`\`
`,
    ),
  );

  files.push(
    file(
      'backend/package.json',
      'json',
      JSON.stringify(
        {
          name: `${name}-backend`,
          private: true,
          version: '0.1.0',
          type: 'module',
          scripts: { dev: 'tsx watch src/index.ts', build: 'tsc', start: 'node dist/index.js', typecheck: 'tsc --noEmit' },
          dependencies: { express: '^4.21.2', zod: '^3.24.1' },
          devDependencies: { '@types/express': '^4.17.21', '@types/node': '^22.10.2', tsx: '^4.19.2', typescript: '^5.7.2' },
        },
        null,
        2,
      ),
    ),
  );

  files.push(
    file(
      'backend/tsconfig.json',
      'json',
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'Bundler',
            strict: true,
            outDir: 'dist',
            rootDir: 'src',
            esModuleInterop: true,
            skipLibCheck: true,
          },
          include: ['src/**/*'],
        },
        null,
        2,
      ),
    ),
  );

  // доменные модели
  const entitiesParsed = entities.map((e) => ({ ...e, parsed: json<EntityField[]>(e.fields, []) }));
  const knownEntityNames = new Set(entities.map((e) => e.name));

  for (const e of entitiesParsed) {
    const en = pascalSlug(e.name);
    const lines: string[] = [`/** ${e.description ?? `Сущность ${e.name}`} */`, `export interface ${en} {`];
    for (const f of e.parsed) {
      const comment = f.constraints ? ` // ${f.constraints}` : '';
      if (isRefField(f)) {
        const refName = f.type.replace(/.*ссылка на\s*/i, '').trim();
        const refType = knownEntityNames.has(refName) ? pascalSlug(refName) : 'string';
        lines.push(`  ${camel(translit(f.name))}${f.required ? '' : '?'}: ${refType === 'string' ? 'string' : `${refType} | null`};${comment}`);
      } else if (/enum/i.test(f.type)) {
        const opts = (f.constraints ?? '')
          .split(/[,;\n]/)
          .map((s) => s.trim())
          .filter(Boolean);
        const union = opts.length ? opts.map((o) => `'${o.replace(/'/g, "\\'")}'`).join(' | ') : 'string';
        lines.push(`  ${camel(translit(f.name))}${f.required ? '' : '?'}: ${union};${comment}`);
      } else {
        lines.push(`  ${camel(translit(f.name))}${f.required ? '' : '?'}: ${mapBackendType(f.type)};${comment}`);
      }
    }
    lines.push('}');
    files.push(file(`backend/src/domain/${slug(e.name)}.ts`, 'typescript', lines.join('\n') + '\n'));
  }

  // DTO и use-cases
  const usedPaths = new Set(files.map((f) => f.path));
  /** Уникальный путь в архиве: одинаковые коды/названия прецедентов не должны перезаписывать файлы. */
  const uniquePath = (base: string) => {
    if (!usedPaths.has(base)) {
      usedPaths.add(base);
      return base;
    }
    let n = 2;
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : '';
    while (usedPaths.has(`${stem}-${n}${ext}`)) n += 1;
    const out = `${stem}-${n}${ext}`;
    usedPaths.add(out);
    return out;
  };

  for (const uc of useCases) {
    const alt = json<AltScenario[]>(uc.alt_scenarios, []);
    const input = json<string[]>(uc.input_fields, []);
    const output = json<string[]>(uc.output_fields, []);
    const base = `${pascalSlug(uc.code)}${pascalSlug(uc.title)}`.slice(0, 60);
    const dtoPath = uniquePath(`backend/src/dto/${slug(uc.code)}-${slug(translit(uc.title))}.dto.ts`);
    const ucPath = uniquePath(`backend/src/use-cases/${slug(uc.code)}-${slug(translit(uc.title))}.ts`);

    const dtoLines: string[] = [`import { z } from 'zod';`, ''];
    dtoLines.push(`/** Входные данные прецедента ${uc.code} «${uc.title}» */`);
    dtoLines.push(`export const ${base}InputSchema = z.object({`);
    for (const ref of input) {
      const [, fieldName] = ref.split('.');
      dtoLines.push(`  ${camel(translit(fieldName ?? ref))}: z.unknown(), // ${ref}`);
    }
    dtoLines.push('}).strict();');
    dtoLines.push('');
    dtoLines.push(`/** Выходные данные прецедента ${uc.code} */`);
    dtoLines.push(`export interface ${base}Output {`);
    for (const ref of output) {
      const [, fieldName] = ref.split('.');
      dtoLines.push(`  ${camel(translit(fieldName ?? ref))}: unknown; // ${ref}`);
    }
    if (!output.length) dtoLines.push('  ok: boolean;');
    dtoLines.push('}');
    files.push(file(dtoPath, 'typescript', dtoLines.join('\n') + '\n'));

    const steps = (uc.main_scenario ?? '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const ucLines: string[] = [];
    ucLines.push(`import { ${base}InputSchema, type ${base}Output } from '../dto/${dtoPath.split('/').pop()!.replace(/\.ts$/, '.js')}';`);
    ucLines.push('');
    ucLines.push(`/**`);
    ucLines.push(` * Прецедент ${uc.code}: ${uc.title}`);
    ucLines.push(` * Актор: ${uc.actor}`);
    if (uc.preconditions) ucLines.push(` * Предусловия: ${uc.preconditions.replace(/\n/g, ' ')}`);
    if (uc.postcondition) ucLines.push(` * Постусловие: ${uc.postcondition.replace(/\n/g, ' ')}`);
    ucLines.push(` */`);
    ucLines.push(`export async function ${camel(base)}(input: unknown): Promise<${base}Output> {`);
    ucLines.push(`  const data = ${base}InputSchema.parse(input);`);
    ucLines.push(`  // TODO: реализовать основной сценарий:`);
    for (const step of steps) ucLines.push(`  // - ${step}`);
    for (const a of alt) ucLines.push(`  // Альтернатива (${a.condition || 'условие не указано'}): ${a.text.replace(/\n/g, ' ')}`);
    ucLines.push(`  void data;`);
    ucLines.push(`  throw new Error('Прецедент ${uc.code} не реализован');`);
    ucLines.push(`}`);
    files.push(file(ucPath, 'typescript', ucLines.join('\n') + '\n'));
  }

  // index
  const indexLines = [
    `import express from 'express';`,
    '',
    `const app = express();`,
    `app.use(express.json());`,
    '',
    `app.get('/health', (_req, res) => res.json({ ok: true, service: '${project.name.replace(/'/g, "\\'")}' }));`,
    '',
    `// Маршруты прецедентов:`,
  ];
  for (const uc of useCases) indexLines.push(`// ${uc.code} ${uc.title}`);
  indexLines.push('');
  indexLines.push(`const port = Number(process.env.PORT ?? 3001);`);
  indexLines.push(`app.listen(port, () => console.log(\`backend listening on :\${port}\`));`);
  files.push(file('backend/src/index.ts', 'typescript', indexLines.join('\n') + '\n'));

  return files;
}

// ---------- каркас frontend ----------
export function generateFrontendSkeleton(project: ScaffoldProject, windows: { name: string }[], transitions: { action: string; from_name: string; to_name: string }[]): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  const name = slug(project.name);

  files.push(
    file(
      'frontend/package.json',
      'json',
      JSON.stringify(
        {
          name: `${name}-frontend`,
          private: true,
          version: '0.1.0',
          type: 'module',
          scripts: { dev: 'vite', build: 'tsc -b && vite build', preview: 'vite preview' },
          dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1', 'react-router-dom': '^6.28.0' },
          devDependencies: {
            '@types/react': '^18.3.12', '@types/react-dom': '^18.3.1', '@vitejs/plugin-react': '^4.3.4',
            typescript: '^5.7.2', vite: '^6.0.5',
          },
        },
        null,
        2,
      ),
    ),
  );

  files.push(
    file(
      'frontend/index.html',
      'html',
      `<!DOCTYPE html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${project.name}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,
    ),
  );

  files.push(
    file(
      'frontend/tsconfig.json',
      'json',
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022', useDefineForClassFields: true, lib: ['ES2022', 'DOM', 'DOM.Iterable'], module: 'ESNext',
            skipLibCheck: true, moduleResolution: 'Bundler', jsx: 'react-jsx', strict: true, noEmit: true,
          },
          include: ['src'],
        },
        null,
        2,
      ),
    ),
  );

  files.push(
    file(
      'frontend/src/main.tsx',
      'typescript',
      `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
`,
    ),
  );

  const routes = windows.map((w) => ({
    path: `/${slug(w.name)}`,
    component: pascalSlug(w.name),
    title: w.name,
  }));

  files.push(
    file(
      'frontend/src/App.tsx',
      'typescript',
      `import { Navigate, Route, Routes } from 'react-router-dom';
${routes.map((r) => `import ${r.component} from './pages/${r.component}';`).join('\n')}

/**
 * Маршруты интерфейса построены по карте переходов модели ТЗ (п. 1.6).
 */
export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="${routes[0]?.path ?? '/'}" replace />} />
${routes.map((r) => `      <Route path="${r.path}" element={<${r.component} />} />`).join('\n')}
    </Routes>
  );
}
`,
    ),
  );

  for (const r of routes) {
    const outgoing = transitions.filter((t) => slug(t.from_name) === r.path.slice(1));
    const links = outgoing
      .map((t) => `        <a href="/${slug(t.to_name)}">${t.action || `Перейти: ${t.to_name}`}</a>`)
      .join('\n');
    files.push(
      file(
        `frontend/src/pages/${r.component}.tsx`,
        'typescript',
        `/**
 * Окно «${r.title}» (п. 1.5 модели ТЗ).
 */
export default function ${r.component}() {
  return (
    <div className="page">
      <h1>${r.title.replace(/</g, '&lt;')}</h1>
      {/* TODO: составить окно по макету */}
      <nav className="nav">
${links || '        {/* переходов нет */}'}
      </nav>
    </div>
  );
}
`,
      ),
    );
  }

  files.push(
    file(
      'frontend/src/styles.css',
      'css',
      `:root { font-family: system-ui, sans-serif; color: #1e293b; }
body { margin: 0; background: #f8fafc; }
.page { max-width: 960px; margin: 0 auto; padding: 24px; }
h1 { font-size: 22px; }
.nav { display: flex; gap: 12px; margin-top: 16px; flex-wrap: wrap; }
.nav a { color: #2563eb; text-decoration: none; padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; }
.nav a:hover { background: #eff6ff; }
`,
    ),
  );

  return files;
}
