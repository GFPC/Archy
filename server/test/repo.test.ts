import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { cleanupRepo, readRepoFiles } from '../src/services/repo.js';
import { tempDir, writeTree } from './helpers.js';

const dirs: string[] = [];
const makeDir = () => {
  const d = tempDir();
  dirs.push(d);
  return d;
};

after(() => {
  for (const d of dirs) cleanupRepo(d);
});

describe('readRepoFiles — обход репозитория', () => {
  it('читает текстовые файлы и считает строки', () => {
    const root = makeDir();
    writeTree(root, 'src/index.ts', 'a\nb\nc');
    const files = readRepoFiles(root);
    assert.equal(files.length, 1);
    assert.equal(files[0]!.path, 'src/index.ts');
    assert.equal(files[0]!.ext, '.ts');
    assert.equal(files[0]!.lines, 3);
    assert.equal(files[0]!.content, 'a\nb\nc');
  });

  it('пути всегда с прямыми слэшами (важно для Windows)', () => {
    const root = makeDir();
    writeTree(root, 'a/b/c/deep.ts', 'x');
    const files = readRepoFiles(root);
    assert.equal(files[0]!.path, 'a/b/c/deep.ts');
    assert.doesNotMatch(files[0]!.path, /\\/);
  });

  it('игнорирует node_modules, .git, dist, tests и прочие служебные каталоги', () => {
    const root = makeDir();
    writeTree(root, 'src/keep.ts', 'x');
    for (const d of ['node_modules', '.git', 'dist', 'build', 'vendor', '__pycache__', 'coverage', 'tests', 'test', '__tests__']) {
      writeTree(root, `${d}/skip.ts`, 'x');
    }
    const paths = readRepoFiles(root).map((f) => f.path);
    assert.deepEqual(paths, ['src/keep.ts']);
  });

  it('пропускает нетекстовые расширения', () => {
    const root = makeDir();
    writeTree(root, 'a.ts', 'x');
    writeTree(root, 'image.png', 'x');
    writeTree(root, 'app.exe', 'x');
    assert.deepEqual(
      readRepoFiles(root).map((f) => f.path),
      ['a.ts'],
    );
  });

  it('пропускает скрытые файлы, но оставляет .env.example', () => {
    const root = makeDir();
    writeTree(root, '.env.example', 'DB=1');
    writeTree(root, '.env', 'SECRET=1');
    writeTree(root, '.gitignore', 'x');
    const paths = readRepoFiles(root).map((f) => f.path);
    assert.ok(paths.includes('.env.example'));
    assert.ok(!paths.includes('.env'));
    assert.ok(!paths.includes('.gitignore'));
  });

  it('пропускает файлы больше 512 КБ', () => {
    const root = makeDir();
    writeTree(root, 'small.ts', 'x'.repeat(1000));
    writeTree(root, 'big.ts', 'x'.repeat(600 * 1024));
    assert.deepEqual(
      readRepoFiles(root).map((f) => f.path),
      ['small.ts'],
    );
  });

  it('не падает на пустом каталоге и несуществующем пути', () => {
    assert.deepEqual(readRepoFiles(makeDir()), []);
    assert.deepEqual(readRepoFiles(path.join(makeDir(), 'нет-такого')), []);
  });

  it('уважает лимит maxRepoFiles и не уходит в бесконечность на глубоких путях', () => {
    const root = makeDir();
    for (let i = 0; i < 30; i += 1) writeTree(root, `src/f${i}.ts`, 'x');
    const files = readRepoFiles(root);
    assert.ok(files.length <= 30);
    // каталог глубиной 20 уровней не обходится целиком (ограничение depth > 12)
    const deep = Array.from({ length: 20 }, (_, i) => `d${i}`).join('/');
    writeTree(root, `${deep}/deep.ts`, 'x');
    assert.ok(!readRepoFiles(root).some((f) => f.path.includes('deep.ts')), 'слишком глубокий путь должен отсекаться');
  });

  it('читает UTF-8 кириллицу без искажений', () => {
    const root = makeDir();
    writeTree(root, 'ru.md', 'Привет, мир — ёжик');
    assert.equal(readRepoFiles(root)[0]!.content, 'Привет, мир — ёжик');
  });

  it('обходит 2000 файлов за разумное время', () => {
    const root = makeDir();
    for (let i = 0; i < 2000; i += 1) writeTree(root, `src/d${i % 40}/f${i}.ts`, `export const x${i} = ${i};`);
    const t0 = performance.now();
    const files = readRepoFiles(root);
    const ms = Math.round(performance.now() - t0);
    assert.equal(files.length, 2000);
    assert.ok(ms < 20_000, `обход занял ${ms} мс`);
    console.log(`      2000 файлов → ${ms} мс`);
  });
});

describe('cleanupRepo — удаление рабочей копии', () => {
  it('удаляет каталог рекурсивно', () => {
    const root = makeDir();
    writeTree(root, 'a/b/c.ts', 'x');
    cleanupRepo(root);
    assert.equal(fs.existsSync(root), false);
  });

  it('не падает на несуществующем пути', () => {
    assert.doesNotThrow(() => cleanupRepo(path.join(tempDir(), 'нет-такого')));
  });
});
