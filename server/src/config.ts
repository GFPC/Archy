import { projectRoot } from './env.js';
import path from 'node:path';
import fs from 'node:fs';

const root = projectRoot;
export { projectRoot };

function str(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Не задана переменная окружения ${name}`);
  return v;
}
function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  env: str('NODE_ENV', 'development'),
  port: num('PORT', 4000),
  appOrigin: str('APP_ORIGIN', 'http://localhost:5173'),

  db: {
    host: str('DB_HOST', '127.0.0.1'),
    port: num('DB_PORT', 3306),
    user: str('DB_USER', 'root'),
    password: str('DB_PASSWORD', ''),
    database: str('DB_NAME', 'archy_db'),
    connectionLimit: num('DB_POOL', 10),
  },

  jwt: {
    secret: str('JWT_SECRET', 'archy-dev-secret'),
    ttlHours: num('JWT_TTL_HOURS', 24),
  },

  storageDir: path.resolve(root, str('STORAGE_DIR', './storage')),
  workDir: path.resolve(root, str('WORK_DIR', './.work')),
  maxWindowImageBytes: num('MAX_WINDOW_IMAGE_MB', 8) * 1024 * 1024,

  git: {
    timeoutSeconds: num('GIT_TIMEOUT_SECONDS', 180),
    maxRepoFiles: num('MAX_REPO_FILES', 4000),
  },

  // ключ для шифрования API-ключей LLM в базе (AES-256-GCM)
  secretsKey: str('SECRETS_KEY', str('JWT_SECRET', 'archy-dev-secret')),
} as const;

for (const dir of [config.storageDir, config.workDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const storagePaths = {
  windows: path.join(config.storageDir, 'windows'),
  exports: path.join(config.storageDir, 'exports'),
  reports: path.join(config.storageDir, 'reports'),
  patches: path.join(config.storageDir, 'patches'),
  scaffolds: path.join(config.storageDir, 'scaffolds'),
};

for (const dir of Object.values(storagePaths)) {
  fs.mkdirSync(dir, { recursive: true });
}
