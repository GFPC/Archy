/** Применяет новые миграции из server/migrations. Запуск: npm run db:migrate */
import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { migrate } from './lib/migrate.mjs';

const localJson = path.resolve('env.local.json');
if (fs.existsSync(localJson)) {
  for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(localJson, 'utf8')))) {
    if (process.env[k] === undefined) process.env[k] = String(v);
  }
}
const conn = await mysql.createConnection({
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'archy_db',
  multipleStatements: true,
  charset: 'utf8mb4',
  allowPublicKeyRetrieval: true,
});
try {
  await migrate(conn);
} catch (e) {
  console.error('Ошибка миграции:', e.message);
  process.exitCode = 1;
} finally {
  await conn.end();
}
