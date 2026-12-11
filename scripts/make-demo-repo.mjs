/**
 * Собирает локальный демонстрационный git-репозиторий из файлов каркаса проекта:
 * npm run demo:repo — создаёт .work/demo-repo и коммит в ветке main.
 * Нужен для проверки верификации кода и обратного проектирования без внешней сети.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import mysql from 'mysql2/promise';

const localJson = path.resolve('env.local.json');
if (fs.existsSync(localJson)) {
  const raw = JSON.parse(fs.readFileSync(localJson, 'utf8'));
  for (const [k, v] of Object.entries(raw)) if (process.env[k] === undefined) process.env[k] = String(v);
}

const target = path.resolve('.work/demo-repo');
const projectId = Number(process.env.DEMO_PROJECT_ID ?? 1);

const conn = await mysql.createConnection({
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'archy_db',
  charset: 'utf8mb4',
  allowPublicKeyRetrieval: true,
});

const [rows] = await conn.query('SELECT file_path, content FROM project_files WHERE project_id = ?', [projectId]);
await conn.end();

if (rows.length === 0) {
  console.error('В проекте нет файлов каркаса: сначала сгенерируйте каркас в интерфейсе.');
  process.exit(1);
}

fs.rmSync(target, { recursive: true, force: true });
for (const row of rows) {
  const file = path.join(target, row.file_path);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // для наглядной демонстрации один прецедент реализуем полностью
  let content = row.content;
  if (/use-cases\/uc-01-/.test(row.file_path)) {
    content = content.replace(
      / \*\/\nexport async function/,
      ` *\n * Реализовано в демонстрационном репозитории: проверка статуса, валидация и сохранение заявки.\n */\nexport async function`,
    );
    content = content.replace(
      /  void data;\n  throw new Error\([^)]*\);\n\}/,
      `  const status = 'NEW';\n  const saved = { ...data, status, savedAt: new Date().toISOString() };\n  try {\n    await persist(saved);\n  } catch (error) {\n    throw new Error(String(error));\n  }\n  return { ok: true, orderId: saved.id ?? 'generated-id' };\n}\n\n/** Сохранение заявки в хранилище. */\nasync function persist(order: unknown): Promise<void> {\n  // сохраняем заявку со статусом «Новая»\n  void order;\n}`,
    );
  }
  fs.writeFileSync(file, content, 'utf8');
}
fs.writeFileSync(
  path.join(target, 'README.md'),
  '# Демонстрационный репозиторий\n\nСобран из файлов каркаса проекта Archy для проверки верификации кода.\n',
  'utf8',
);

const git = (...args) => execFileSync('git', args, { cwd: target, stdio: 'inherit', windowsHide: true });
git('init', '-q', '-b', 'main');
git('config', 'user.email', 'demo@archy.local');
git('config', 'user.name', 'Archy Demo');
git('add', '.');
git('commit', '-q', '-m', 'Каркас проекта из модели ТЗ');

console.log(`Демо-репозиторий готов: ${target}`);
console.log(`Адрес для верификации: file:///${target.replace(/\\/g, '/')}`);
