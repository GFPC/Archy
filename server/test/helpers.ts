/**
 * Общие помощники для тестов ядра Archy.
 *
 * Тесты не требуют БД: пул mysql ленивый, поэтому импорт сервисов безопасен.
 * Проверяются чистые функции: разбор кода, верификация, проверка модели,
 * PlantUML, каркас, экспорт.
 */
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import type { RepoFile } from '../src/services/repo.js';

const EXT = (p: string) => path.extname(p).toLowerCase();

/** Собирает RepoFile так же, как это делает readRepoFiles. */
export function file(p: string, content: string): RepoFile {
  return {
    path: p,
    absPath: `/tmp/repo/${p}`,
    ext: EXT(p),
    content,
    lines: content.split(/\r?\n/).length,
  };
}

/** Повторяет строку n раз через перевод строки. */
export const rep = (line: string, n: number) => Array.from({ length: n }, () => line).join('\n');

/** Синтетический репозиторий: `files` файлов, эндпоинты + классы. */
export function syntheticRepo(files: number, lines = 40): RepoFile[] {
  const out: RepoFile[] = [];
  for (let i = 0; i < files; i += 1) {
    const body: string[] = ["import { Router } from 'express';", 'const router = Router();', `// модуль ${i}`];
    for (let j = 0; j < Math.max(1, Math.floor(lines / 4)); j += 1) {
      body.push(`router.get('/api/mod${i}/item${j}', handler${i}_${j});`);
      body.push(`export class Mod${i}Service${j} {`);
      body.push(`  async run${j}(id: string) { return { id }; }`);
      body.push('}');
    }
    out.push(file(`backend/src/mod${i}.ts`, body.join('\n')));
  }
  return out;
}

/** Временный каталог, удаляется после теста. */
export function tempDir(prefix = 'archy-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Создаёт файл внутри каталога, создавая промежуточные папки. */
export function writeTree(root: string, rel: string, content: string): void {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
}

/** Потребление памяти процессом, МБ. */
export const rssMb = () => Math.round(process.memoryUsage().rss / 1024 / 1024);

/** Замер синхронной функции. */
export function timed<T>(fn: () => T): { value: T; ms: number } {
  const t0 = performance.now();
  const value = fn();
  return { value, ms: Math.round(performance.now() - t0) };
}

// ---------- строки модели (как их отдаёт БД) ----------

export const useCaseRow = (over: Record<string, unknown> = {}) => ({
  id: 1,
  code: 'UC-01',
  title: 'Оформить заказ',
  actor: 'Менеджер',
  preconditions: 'Клиент авторизован',
  main_scenario: 'Менеджер выбирает товары\nСистема проверяет остатки\nСистема сохраняет заказ',
  postcondition: 'Заказ создан',
  alt_scenarios: JSON.stringify([{ condition: 'Нет товара', text: 'Система показывает ошибку' }]),
  input_fields: JSON.stringify(['Order.total']),
  output_fields: JSON.stringify(['Order.id']),
  status: 'FILLED',
  ...over,
});

export const windowRow = (over: Record<string, unknown> = {}) => ({
  id: 1,
  name: 'Заказы',
  use_case_ids: JSON.stringify([1]),
  map_x: 10,
  map_y: 20,
  ...over,
});

export const transitionRow = (over: Record<string, unknown> = {}) => ({
  id: 1,
  from_window_id: 1,
  to_window_id: 2,
  action: 'Открыть карточку',
  transition_condition: null,
  use_case_id: 1,
  from_name: 'Заказы',
  to_name: 'Карточка заказа',
  ...over,
});

export const entityRow = (over: Record<string, unknown> = {}) => ({
  id: 1,
  name: 'Order',
  description: 'Заказ',
  fields: JSON.stringify([
    { name: 'id', type: 'number', required: true, constraints: 'PK' },
    { name: 'total', type: 'number', required: true, constraints: '>= 0' },
  ]),
  ...over,
});
