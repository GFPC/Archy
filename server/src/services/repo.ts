import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from '../config.js';

const exec = promisify(execFile);

export interface RepoFile {
  /** путь относительно корня репозитория */
  path: string;
  absPath: string;
  ext: string;
  content: string;
  lines: number;
}

const TEXT_EXT = new Set([
  '.py', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.go', '.java', '.kt', '.cs', '.php', '.rb', '.rs',
  '.vue', '.svelte', '.sql', '.json', '.yaml', '.yml', '.md', '.txt', '.html', '.css', '.scss',
  // .env.example — единственный скрытый файл, который читается (см. walk)
  '.example',
]);

const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'target', 'bin', 'obj', 'vendor', '__pycache__',
  '.venv', 'venv', 'env', '.next', '.nuxt', 'coverage', '.idea', '.vscode', 'migrations', 'tests', 'test',
  '__tests__', 'spec', 'docs', 'storage', '.work',
]);

/** Клонирует репозиторий во временную папку (п. 1.10, 1.13). */
export async function cloneRepo(repoUrl: string, branch: string, jobKey: string): Promise<string> {
  // допускаем https/ssh и локальные пути (file:// и обычный путь к каталогу с репозиторием)
  const isUrl = /^(https?:\/\/|git@|ssh:\/\/|file:\/\/)/i.test(repoUrl);
  if (!isUrl) {
    throw new Error('Репозиторий или ветка недоступны. Проверьте адрес, ветку и права доступа');
  }
  const target = path.join(config.workDir, jobKey);
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });

  try {
    await exec('git', ['clone', '--depth', '1', '--branch', branch || 'main', '--single-branch', repoUrl, target], {
      timeout: config.git.timeoutSeconds * 1000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
  } catch (e) {
    fs.rmSync(target, { recursive: true, force: true });
    const message = e instanceof Error ? e.message : '';
    if (/not found|Could not resolve|does not exist|authentication|couldn't find remote ref/i.test(message)) {
      throw new Error('Репозиторий или ветка недоступны. Проверьте адрес, ветку и права доступа');
    }
    throw new Error('Репозиторий или ветка недоступны. Проверьте адрес, ветку и права доступа');
  }
  return target;
}

/** Читает исходный код поддерживаемых технологий из каталога. */
export function readRepoFiles(root: string): RepoFile[] {
  const out: RepoFile[] = [];
  const walk = (dir: string, depth: number) => {
    if (out.length >= config.git.maxRepoFiles || depth > 12) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= config.git.maxRepoFiles) break;
      if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name.toLowerCase())) continue;
        walk(abs, depth + 1);
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (!TEXT_EXT.has(ext)) continue;
      try {
        const stat = fs.statSync(abs);
        if (stat.size > 512 * 1024) continue;
        const content = fs.readFileSync(abs, 'utf8');
        out.push({
          path: path.relative(root, abs).replace(/\\/g, '/'),
          absPath: abs,
          ext,
          content,
          lines: content.split(/\r?\n/).length,
        });
      } catch {
        /* пропускаем нечитаемые файлы */
      }
    }
  };
  walk(root, 0);
  return out;
}

export function cleanupRepo(root: string) {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    /* игнорируем */
  }
}
