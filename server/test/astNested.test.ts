import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeCode } from '../src/services/codeAnalysis.js';
import { analyzeRepo } from '../src/services/astAnalysis.js';
import { importedRepoFiles } from '../src/services/aiSemantic.js';
import type { RepoFile } from '../src/services/repo.js';

const f = (path: string, content: string): RepoFile => ({
  path,
  absPath: `/${path}`,
  ext: path.slice(path.lastIndexOf('.')),
  content,
  lines: content.split('\n').length,
});

describe('вложенные роутеры Python', () => {
  const files = [
    f('pkg/main.py', ['from fastapi import FastAPI', 'from .api import router', 'app = FastAPI()', 'app.include_router(router, prefix="/api")', ''].join('\n')),
    f(
      'pkg/api/__init__.py',
      ['from fastapi import APIRouter', 'from .routes import users', 'router = APIRouter()', 'router.include_router(router=users.router, tags=["U"], prefix="/user")', ''].join('\n'),
    ),
    f('pkg/api/routes/users.py', ['from fastapi import APIRouter', 'router = APIRouter()', '', '@router.get("")', 'def current():', '    return {}', ''].join('\n')),
  ];

  it('префикс через router=... и два уровня подключения', () => {
    const code = analyzeRepo(files, analyzeCode);
    assert.deepEqual(
      code.endpoints.map((e) => `${e.method} ${e.path}`),
      ['GET /api/user'],
    );
  });
});

describe('importedRepoFiles', () => {
  const known = ['app/routes/a.py', 'app/services/users.py', 'app/services/__init__.py', 'app/models.py', 'web/Page.tsx', 'web/api/client.ts'];

  it('Python: абсолютный импорт подмодуля и относительный импорт', () => {
    const src = ['from app.services import users', 'from ..models import User', ''].join('\n');
    assert.deepEqual(importedRepoFiles('app/routes/a.py', src, known).sort(), ['app/models.py', 'app/services/users.py']);
  });

  it('TypeScript: относительные импорты', () => {
    assert.deepEqual(importedRepoFiles('web/Page.tsx', "import { get } from './api/client';", known), ['web/api/client.ts']);
  });
});
