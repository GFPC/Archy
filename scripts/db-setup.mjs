/**
 * Применяет docs/archy_db.sql (пересоздаёт базу archy_db со схемой и демо-данными).
 * Запуск: npm run db:setup
 */
import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { migrate } from './lib/migrate.mjs';

// локальные настройки: .env и/или env.local.json
const localJson = path.resolve('env.local.json');
if (fs.existsSync(localJson)) {
  const raw = JSON.parse(fs.readFileSync(localJson, 'utf8'));
  for (const [k, v] of Object.entries(raw)) if (process.env[k] === undefined) process.env[k] = String(v);
}

const sqlPath = path.resolve('docs/archy_db.sql');
if (!fs.existsSync(sqlPath)) {
  console.error(`Не найден файл со схемой: ${sqlPath}`);
  process.exit(1);
}

const sql = fs.readFileSync(sqlPath, 'utf8');
const conn = await mysql.createConnection({
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  multipleStatements: true,
  charset: 'utf8mb4',
  allowPublicKeyRetrieval: true,
});

try {
  await conn.query(sql);
  await conn.query(`USE \`${process.env.DB_NAME ?? 'archy_db'}\``);
  await migrate(conn);
  const [rows] = await conn.query('SELECT DATABASE() AS db');
  const [tables] = await conn.query(
    'SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ?',
    [process.env.DB_NAME ?? 'archy_db'],
  );
  console.log(`Схема применена: ${process.env.DB_NAME ?? 'archy_db'}, таблиц и представлений: ${tables[0].n}`);
} catch (e) {
  console.error('Ошибка применения схемы:', e.message);
  process.exitCode = 1;
} finally {
  await conn.end();
}
