import crypto from 'node:crypto';
import { config } from './config.js';

const key = crypto.createHash('sha256').update(config.secretsKey).digest();

/** AES-256-GCM: хранит API-ключи LLM в защищённом виде (iv:tag:data в base64). */
export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join(':');
}

export function decryptSecret(payload: string): string {
  const parts = payload.split(':');
  const [ivB64, tagB64, dataB64] = parts;
  // пустой секрет шифруется в пустой третий сегмент — проверяем количество частей,
  // а не «истинность» строки, иначе расшифровка пустой строки невозможна
  if (parts.length !== 3 || !ivB64 || !tagB64 || dataB64 === undefined) {
    throw new Error('Повреждённое значение секрета');
  }
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Повреждённое значение секрета');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Повреждённое значение секрета');
  }
}

/** Маска для отображения: sk-ant-api03-••••••••1a2b */
export function maskSecret(plain: string): string {
  if (!plain) return '';
  const tail = plain.slice(-4);
  const head = plain.slice(0, Math.min(14, Math.max(3, plain.length - 8)));
  return `${head}${'•'.repeat(Math.max(6, Math.min(24, plain.length - head.length - 4)))}${tail}`;
}
