/**
 * Раннер версионных миграций: server/migrations/NNN_name.(sql|mjs).
 * .sql выполняется целиком, .mjs экспортирует по умолчанию async (conn) => void.
 * Применённые версии лежат в schema_migrations; изменённый после применения .sql-файл — ошибка.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function migrate(conn, dir = path.resolve('server/migrations'), log = console.log) {
  await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(20) NOT NULL PRIMARY KEY,
      name VARCHAR(200) NOT NULL,
      checksum CHAR(64) NOT NULL,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  const [done] = await conn.query('SELECT version, checksum FROM schema_migrations');
  const applied = new Map(done.map((r) => [r.version, r.checksum]));

  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d+_.+\.(sql|mjs)$/.test(f)).sort() : [];
  let count = 0;
  for (const file of files) {
    const [, version, name] = file.match(/^(\d+)_(.+)\.(?:sql|mjs)$/);
    const full = path.join(dir, file);
    const sum = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    if (applied.has(version)) {
      if (applied.get(version) !== sum) throw new Error(`Миграция ${file} изменена после применения`);
      continue;
    }
    log(`→ миграция ${file}`);
    if (file.endsWith('.sql')) await conn.query(fs.readFileSync(full, 'utf8'));
    else await (await import(pathToFileURL(full).href)).default(conn);
    await conn.query('INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)', [version, name, sum]);
    count += 1;
  }
  log(count ? `Применено миграций: ${count}` : 'База актуальна, миграций нет');
  return count;
}
