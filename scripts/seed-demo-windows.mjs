/**
 * Демонстрационные макеты окон: копирует изображения экранов из docs/assets/screens
 * в хранилище и привязывает их к окнам демо-проекта (чтобы макеты были видны в интерфейсе).
 */
import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';

const localJson = path.resolve('env.local.json');
if (fs.existsSync(localJson)) {
  const raw = JSON.parse(fs.readFileSync(localJson, 'utf8'));
  for (const [k, v] of Object.entries(raw)) if (process.env[k] === undefined) process.env[k] = String(v);
}

const storageDir = path.resolve(process.env.STORAGE_DIR ?? './storage');
const windowsDir = path.join(storageDir, 'windows');
fs.mkdirSync(windowsDir, { recursive: true });

const map = {
  'login.png': '03.png',
  'dispatcher_panel.png': '04.png',
  'order_form.png': '05.png',
  'client_orders.png': '06.png',
  'order_card.png': '07.png',
  'assign_courier.png': '08.png',
  'report.png': '09.png',
  'notifications.png': '10.png',
};

const conn = await mysql.createConnection({
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'archy_db',
  charset: 'utf8mb4',
  allowPublicKeyRetrieval: true,
});

const [rows] = await conn.query('SELECT id, name, image_path FROM ui_windows');
for (const row of rows) {
  const base = path.basename(row.image_path ?? '') || `${row.id}.png`;
  const source = map[base];
  if (!source) continue;
  const src = path.resolve('docs/assets/screens', source);
  if (!fs.existsSync(src)) continue;
  const target = path.join(windowsDir, base);
  fs.copyFileSync(src, target);
  await conn.query('UPDATE ui_windows SET image_path = ? WHERE id = ?', [target, row.id]);
  console.log(`окно «${row.name}»: ${target}`);
}

await conn.end();
console.log('Макеты демо-проекта готовы.');
