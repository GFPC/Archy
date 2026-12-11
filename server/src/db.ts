import mysql from 'mysql2/promise';
import { config } from './config.js';

export const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  waitForConnections: true,
  connectionLimit: config.db.connectionLimit,
  charset: 'utf8mb4',
  dateStrings: false,
  supportBigNumbers: true,
  timezone: 'Z',
  allowPublicKeyRetrieval: true,
});

export type Row = Record<string, any>;

export async function query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await pool.query(sql, params);
  return rows as T[];
}

export async function queryOne<T = Row>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows.length ? (rows[0] as T) : null;
}

export async function execute(sql: string, params: unknown[] = []) {
  const [result] = await pool.execute(sql, params as any[]);
  return result as mysql.ResultSetHeader;
}

/** INSERT/UPDATE/DELETE через pool.query (поддерживает JSON-массивы в параметрах). */
export async function run(sql: string, params: unknown[] = []) {
  const [result] = await pool.query(sql, params as any[]);
  return result as mysql.ResultSetHeader;
}

/** INSERT, возвращает вставленный id. */
export async function insert(sql: string, params: unknown[] = []): Promise<number> {
  const result = await run(sql, params);
  return Number(result.insertId);
}

export async function tx<T>(fn: (conn: mysql.PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/** Разбирает JSON-колонку, пришедшую строкой (на случай старых драйверов). */
export function json<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  // если вызывающий ждёт массив (JSON-колонка-список), а пришёл объект или скаляр —
  // отдаём fallback: иначе .map/.flatMap по колонке падает и роняет запрос целиком
  if (Array.isArray(fallback) && !Array.isArray(parsed)) return fallback;
  return parsed as T;
}
