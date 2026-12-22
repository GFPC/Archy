import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeCode } from '../src/services/codeAnalysis.js';
import { analyzeRepo, routeMatches } from '../src/services/astAnalysis.js';
import { findUndocumentedEndpoints } from '../src/services/verification.js';
import type { RepoFile } from '../src/services/repo.js';

const f = (path: string, content: string): RepoFile => ({
  path,
  absPath: `/${path}`,
  ext: path.slice(path.lastIndexOf('.')),
  content,
  lines: content.split('\n').length,
});

const PY = [
  f(
    'app/main.py',
    `from fastapi import FastAPI
from .catalog import books

app = FastAPI()
app.include_router(books.router, prefix="/api")


@app.post("/admin/purge")
def purge_all():
    return {}
`,
  ),
  f(
    'app/catalog/books.py',
    `from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/books")


class NewBook(BaseModel):
    title: str
    isbn: str


@router.post("")
def add_book(p: NewBook):
    raise HTTPException(status_code=409, detail="x")


@router.get("/{book_id}")
def get_book(book_id: str):
    return {}
`,
  ),
];

const TS = [
  f(
    'web/App.tsx',
    `import { Route, Routes } from 'react-router-dom';
import Home from './pages/Home';
import Detail from './pages/Detail';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/items/:id" element={<Detail />} />
    </Routes>
  );
}
`,
  ),
  f(
    'web/pages/Home.tsx',
    `import { Link } from 'react-router-dom';
export default function Home() {
  return <Link to="/items/1">Открыть</Link>;
}
`,
  ),
  f(
    'web/pages/Detail.tsx',
    `import { useNavigate } from 'react-router-dom';
export default function Detail() {
  const navigate = useNavigate();
  return <button onClick={() => navigate('/')}>Назад</button>;
}
`,
  ),
];

describe('astAnalysis: Python', () => {
  const code = analyzeRepo(PY, analyzeCode);

  it('эндпоинты с префиксами подключения и роутера', () => {
    const paths = code.endpoints.map((e) => `${e.method} ${e.path}`).sort();
    assert.deepEqual(paths, ['GET /api/books/{book_id}', 'POST /admin/purge', 'POST /api/books']);
  });

  it('функции верхнего уровня не приписываются предыдущему классу', () => {
    const cls = code.classes.find((c) => c.name === 'NewBook')!;
    assert.equal(cls.methods.length, 0);
    const fn = code.classes.find((c) => c.name === 'add_book')!;
    assert.equal(fn.kind, 'function');
    assert.match(fn.note ?? '', /POST \/api\/books/);
    assert.match(fn.note ?? '', /409/);
  });

  it('модель Pydantic с полями', () => {
    assert.deepEqual(code.models.find((m) => m.name === 'NewBook')?.fields.map((x) => x.name), ['title', 'isbn']);
  });

  it('эндпоинт вне подтверждённых прецедентов найден', () => {
    const links = [{ element_kind: 'USE_CASE' as const, element_id: 1, code_ref: 'app/catalog/books.py: add_book', status: 'CONFIRMED' as const }];
    assert.deepEqual(findUndocumentedEndpoints(code, links).map((e) => e.path), ['/admin/purge']);
  });

  it('синтаксическая ошибка файла не роняет разбор', () => {
    const broken = analyzeRepo([f('bad.py', 'def (:\n')], analyzeCode);
    assert.ok(broken.ast?.errors.length);
  });
});

describe('astAnalysis: TypeScript', () => {
  const code = analyzeRepo(TS, analyzeCode);

  it('компоненты, включая export default function', () => {
    assert.deepEqual(code.classes.filter((c) => c.kind === 'component').map((c) => c.name).sort(), ['App', 'Detail', 'Home']);
  });

  it('маршруты связаны с файлами компонентов по импортам', () => {
    const rc = code.ast!.routeComponents;
    assert.equal(rc.find((r) => r.route === '/')?.componentFile, 'web/pages/Home.tsx');
    assert.equal(rc.find((r) => r.route === '/items/:id')?.componentFile, 'web/pages/Detail.tsx');
  });

  it('переходы: Link, navigate', () => {
    const nav = code.ast!.navigations.map((n) => `${n.file.split('/').pop()}->${n.target}`).sort();
    assert.deepEqual(nav, ['Detail.tsx->/', 'Home.tsx->/items/1']);
  });
});

describe('routeMatches', () => {
  it('параметры и слеши', () => {
    assert.ok(routeMatches('/items/:id', '/items/1'));
    assert.ok(routeMatches('/', '/'));
    assert.ok(routeMatches('/a/b/', '/a/b'));
    assert.ok(!routeMatches('/items/:id', '/items'));
    assert.ok(!routeMatches('/books/new', '/loans'));
  });
});
