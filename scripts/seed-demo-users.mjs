/**
 * Демо-учётные записи: задаёт реальные bcrypt-хеши для пользователей из docs/archy_db.sql
 * (в схеме хранятся заглушки). Пароль по умолчанию: Arсhy — см. DEMO_PASSWORD ниже.
 */
import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';

const localJson = path.resolve('env.local.json');
if (fs.existsSync(localJson)) {
  const raw = JSON.parse(fs.readFileSync(localJson, 'utf8'));
  for (const [k, v] of Object.entries(raw)) if (process.env[k] === undefined) process.env[k] = String(v);
}

const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'Archy2026';

const users = [
  { email: 'ivanov@company.ru', fullName: 'Иванов Алексей', role: 'USER' },
  { email: 'support@company.ru', fullName: 'Сергей Ковалёв', role: 'SUPPORT' },
  { email: 'admin@company.ru', fullName: 'Дмитрий Архипов', role: 'ADMIN' },
];

const conn = await mysql.createConnection({
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'archy_db',
  charset: 'utf8mb4',
  allowPublicKeyRetrieval: true,
});

const hash = await bcrypt.hash(DEMO_PASSWORD, 12);
for (const u of users) {
  const [rows] = await conn.query('SELECT id FROM users WHERE email = ?', [u.email]);
  if (rows.length) {
    await conn.query('UPDATE users SET password_hash = ?, full_name = ?, role = ?, is_active = TRUE WHERE email = ?', [
      hash,
      u.fullName,
      u.role,
      u.email,
    ]);
  } else {
    await conn.query('INSERT INTO users (full_name, email, password_hash, role, is_active) VALUES (?, ?, ?, ?, TRUE)', [
      u.fullName,
      u.email,
      hash,
      u.role,
    ]);
  }
  console.log(`${u.email} (${u.role}) — пароль ${DEMO_PASSWORD}`);
}

await conn.end();
console.log('Демо-пользователи готовы.');
