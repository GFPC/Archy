/**
 * Загружает локальные настройки: .env (если есть) и env.local.json.
 * Файл ищется в текущем каталоге и выше (workspace-скрипты запускаются из server/).
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

function findUp(file: string, depth = 4): string | null {
  let dir = process.cwd();
  for (let i = 0; i < depth; i += 1) {
    const candidate = path.join(dir, file);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const localPath = findUp('env.local.json');
if (localPath) {
  const raw = JSON.parse(fs.readFileSync(localPath, 'utf8')) as Record<string, unknown>;
  for (const [k, v] of Object.entries(raw)) {
    if (process.env[k] === undefined && v !== null && v !== undefined) {
      process.env[k] = String(v);
    }
  }
}

// корень проекта — каталог, где лежит env.local.json (или текущий)
export const projectRoot = localPath ? path.dirname(localPath) : process.cwd();
