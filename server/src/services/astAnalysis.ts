import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import type { RepoFile } from './repo.js';
import type { CodeAnalysis, CodeClass, CodeEndpoint, CodeModel, CodeRoute } from './codeAnalysis.js';
import { PY_AST_SCRIPT } from './pyAstScript.js';

/**
 * Детерминированный слой разбора кода: настоящие парсеры вместо регулярных выражений.
 *  - Python: модуль ast (эндпоинты с учётом префиксов роутеров, функции, модели Pydantic, коды ошибок HTTP);
 *  - TypeScript/TSX: компилятор TypeScript (компоненты, маршруты <Route>, переходы navigate/Link/href).
 * Результат заменяет данные регулярного разбора для этих языков; ИИ получает только реальные символы.
 * Код репозитория не исполняется и не импортируется.
 */

export interface CodeNavigation {
  file: string;
  /** адрес, на который ведёт переход: navigate('/books/new'), <Link to="/">, <a href> */
  target: string;
  line: number;
}

export interface RouteComponent {
  route: string;
  routeFile: string;
  component: string;
  /** файл, где реализован компонент окна (по импортам файла с маршрутами) */
  componentFile: string | null;
}

export interface AstInfo {
  python: boolean;
  typescript: boolean;
  navigations: CodeNavigation[];
  routeComponents: RouteComponent[];
  errors: string[];
}

export const EMPTY_AST: AstInfo = { python: false, typescript: false, navigations: [], routeComponents: [], errors: [] };

/* ------------------------------ Python ------------------------------ */

function runPython(files: RepoFile[]): {
  endpoints: CodeEndpoint[];
  classes: CodeClass[];
  models: CodeModel[];
  errors: string[];
} | null {
  const py = files.filter((f) => f.ext === '.py');
  if (py.length === 0) return null;
  for (const bin of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {
    try {
      const raw = execFileSync(bin, ['-c', PY_AST_SCRIPT], {
        input: JSON.stringify(py.map((f) => ({ path: f.path, content: f.content }))),
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
      const j = JSON.parse(raw) as {
        endpoints: { method: string; path: string; file: string; line: number; handler: string; statuses: number[] }[];
        classes: { name: string; file: string; line: number; kind: 'class' | 'function'; methods: { name: string; line: number }[]; fields: string[]; note: string }[];
        models: { name: string; file: string; line: number; fields: { name: string; nullable: boolean; type?: string }[] }[];
        errors: string[];
      };
      const epOf = new Map(j.endpoints.map((e) => [`${e.file}#${e.handler}`, e]));
      return {
        endpoints: j.endpoints.map((e) => ({
          path: e.path,
          method: e.method,
          repoFile: e.file,
          framework: 'Python AST',
          handler: e.handler,
          line: e.line,
        })),
        classes: j.classes.map((c) => ({
          name: c.name,
          repoFile: c.file,
          line: c.line,
          kind: c.kind,
          methods: c.methods.map((m) => ({ name: m.name, line: m.line, body: '' })),
          fields: c.fields,
          note: (() => {
            const ep = epOf.get(`${c.file}#${c.name}`);
            if (!ep) return c.note || undefined;
            const err = c.note.includes('; ') ? c.note.slice(c.note.indexOf('; ')) : '';
            return `${ep.method} ${ep.path}${err}`;
          })(),
        })),
        models: j.models.map((m) => ({ name: m.name, repoFile: m.file, line: m.line, fields: m.fields })),
        errors: j.errors,
      };
    } catch {
      /* пробуем следующий интерпретатор */
    }
  }
  return null;
}

/* ---------------------------- TypeScript ---------------------------- */

function hasJsx(node: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

const strOf = (n: ts.Node | undefined): string | null => {
  if (!n) return null;
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isJsxExpression(n) && n.expression) return strOf(n.expression);
  return null;
};

function resolveImport(from: string, spec: string, known: Set<string>): string | null {
  if (!spec.startsWith('.')) return null;
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
  const parts = `${dir}/${spec}`.split('/').filter(Boolean);
  const stack: string[] = [];
  for (const p of parts) (p === '..' ? stack.pop() : p !== '.' ? stack.push(p) : null);
  const base = stack.join('/');
  for (const ext of ['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts', '/index.jsx', '/index.js']) {
    if (known.has(base + ext)) return base + ext;
  }
  return null;
}

function runTypeScript(files: RepoFile[]): {
  classes: CodeClass[];
  routes: CodeRoute[];
  navigations: CodeNavigation[];
  routeComponents: RouteComponent[];
  fileNames: Set<string>;
} | null {
  const src = files.filter((f) => ['.ts', '.tsx', '.js', '.jsx'].includes(f.ext));
  if (src.length === 0) return null;
  const known = new Set(files.map((f) => f.path));
  const classes: CodeClass[] = [];
  const routes: CodeRoute[] = [];
  const navigations: CodeNavigation[] = [];
  const routeComponents: RouteComponent[] = [];
  const fileNames = new Set<string>();

  for (const f of src) {
    const sf = ts.createSourceFile(f.path, f.content, ts.ScriptTarget.Latest, true, f.ext.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    const baseName = f.path.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
    const imports = new Map<string, string>(); // локальное имя -> файл
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
        const target = resolveImport(f.path, st.moduleSpecifier.text, known);
        if (!target || !st.importClause) continue;
        if (st.importClause.name) imports.set(st.importClause.name.text, target);
        const nb = st.importClause.namedBindings;
        if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) imports.set(el.name.text, target);
      }
    }

    // компоненты: функции и стрелочные функции с JSX
    const addComponent = (name: string, node: ts.Node) => {
      if (!/^[A-Z]/.test(name) || !hasJsx(node)) return;
      fileNames.add(f.path);
      classes.push({ name, repoFile: f.path, line: lineOf(node), kind: 'component', methods: [], fields: [] });
    };
    for (const st of sf.statements) {
      if (ts.isFunctionDeclaration(st) && hasJsx(st)) {
        addComponent(st.name?.text ?? baseName.replace(/^./, (c) => c.toUpperCase()), st);
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
            addComponent(d.name.text, d.initializer);
          }
        }
      } else if (ts.isExportAssignment(st) && (ts.isArrowFunction(st.expression) || ts.isFunctionExpression(st.expression)) && hasJsx(st.expression)) {
        addComponent(baseName.replace(/^./, (c) => c.toUpperCase()), st);
      }
    }

    // маршруты и переходы
    const visit = (n: ts.Node, parentPath: string) => {
      let nextParent = parentPath;
      if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
        const tag = n.tagName.getText(sf);
        const attrs = new Map<string, ts.JsxAttribute>();
        for (const a of n.attributes.properties) if (ts.isJsxAttribute(a) && ts.isIdentifier(a.name)) attrs.set(a.name.text, a);
        if (tag === 'Route') {
          const p = strOf(attrs.get('path')?.initializer) ?? (attrs.has('index') ? '' : null);
          if (p !== null) {
            const full = ('/' + [parentPath, p].join('/')).replace(/\/+/g, '/').replace(/(.)\/$/, '$1') || '/';
            nextParent = full;
            routes.push({ route: full, repoFile: f.path, line: lineOf(n), framework: 'React Router' });
            // element={<X />} или Component={X}
            let comp: string | null = null;
            const el = attrs.get('element')?.initializer;
            if (el && ts.isJsxExpression(el) && el.expression) {
              const e = el.expression;
              if (ts.isJsxSelfClosingElement(e)) comp = e.tagName.getText(sf);
              else if (ts.isJsxElement(e)) comp = e.openingElement.tagName.getText(sf);
            }
            const c2 = attrs.get('Component')?.initializer;
            if (!comp && c2 && ts.isJsxExpression(c2) && c2.expression) comp = c2.expression.getText(sf);
            if (comp) routeComponents.push({ route: full, routeFile: f.path, component: comp, componentFile: imports.get(comp) ?? null });
          }
        }
        if (tag === 'Link' || tag === 'NavLink' || tag === 'Navigate') {
          const t = strOf(attrs.get('to')?.initializer);
          if (t) navigations.push({ file: f.path, target: t, line: lineOf(n) });
        }
        if (tag === 'a') {
          const t = strOf(attrs.get('href')?.initializer);
          if (t && t.startsWith('/')) navigations.push({ file: f.path, target: t, line: lineOf(n) });
        }
      }
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(sf);
        if (/^(navigate|redirect|router\.(push|replace)|history\.(push|replace))$/.test(callee)) {
          const t = strOf(n.arguments[0]);
          if (t) navigations.push({ file: f.path, target: t, line: lineOf(n) });
        }
      }
      // вложенные <Route> наследуют путь родителя только внутри его элемента
      if (ts.isJsxElement(n)) {
        const op = n.openingElement;
        visit(op, parentPath);
        let childParent = parentPath;
        if (op.tagName.getText(sf) === 'Route') {
          const attrP = op.attributes.properties.find((a) => ts.isJsxAttribute(a) && ts.isIdentifier(a.name) && a.name.text === 'path') as ts.JsxAttribute | undefined;
          const p = strOf(attrP?.initializer);
          if (p !== null && p !== undefined) childParent = ('/' + [parentPath, p].join('/')).replace(/\/+/g, '/');
        }
        n.children.forEach((c) => visit(c, childParent));
        return;
      }
      ts.forEachChild(n, (c) => visit(c, nextParent));
    };
    visit(sf, '');
  }
  return { classes, routes, navigations, routeComponents, fileNames };
}

/* ------------------------------ слияние ------------------------------ */

/** Заменяет регулярный разбор Python и TS/TSX данными парсеров, остальные языки не трогает. */
export function enhanceWithAst(code: CodeAnalysis, files: RepoFile[]): AstInfo {
  const info: AstInfo = { ...EMPTY_AST, navigations: [], routeComponents: [], errors: [] };

  const py = runPython(files);
  if (py) {
    info.python = true;
    info.errors.push(...py.errors);
    code.endpoints = [...code.endpoints.filter((e) => !e.repoFile.endsWith('.py')), ...py.endpoints];
    code.classes = [...code.classes.filter((c) => !c.repoFile.endsWith('.py')), ...py.classes];
    code.models = [...code.models.filter((m) => !m.repoFile.endsWith('.py')), ...py.models];
  }

  const tsr = runTypeScript(files);
  if (tsr) {
    info.typescript = true;
    const isTs = (p: string) => /\.(tsx?|jsx?)$/.test(p);
    // у компонентов регулярный разбор даёт «классы» React, заменяем их найденными компонентами
    code.classes = [...code.classes.filter((c) => !(isTs(c.repoFile) && c.kind === 'component')), ...tsr.classes];
    code.routes = [...code.routes.filter((r) => !(isTs(r.repoFile) && r.framework === 'React Router')), ...tsr.routes];
    info.navigations = tsr.navigations;
    info.routeComponents = tsr.routeComponents;
  }
  code.ast = info;
  return info;
}

/** Разбор кода: регулярный разбор + детерминированные парсеры (Python ast, TypeScript compiler API). */
export function analyzeRepo(files: RepoFile[], analyze: (f: RepoFile[]) => CodeAnalysis): CodeAnalysis {
  const code = analyze(files);
  enhanceWithAst(code, files);
  return code;
}

/** Маршрут совпадает с адресом перехода с учётом параметров вида /loans/:id. */
export function routeMatches(route: string, target: string): boolean {
  const norm = (s: string) => s.replace(/[?#].*$/, '').replace(/\/+$/, '') || '/';
  const a = norm(route).split('/');
  const b = norm(target).split('/');
  if (a.length !== b.length) return false;
  return a.every((seg, i) => seg.startsWith(':') || seg === b[i] || seg === '*');
}
