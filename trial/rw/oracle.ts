// Оракул: что каждая реализация реально отдаёт по спецификации (по дереву разбора), независимо от ИИ.
import fs from 'node:fs';
import path from 'node:path';
import { readRepoFiles } from '../../server/src/services/repo.js';
import { analyzeCode } from '../../server/src/services/codeAnalysis.js';
import { analyzeRepo } from '../../server/src/services/astAnalysis.js';
import { SPEC_OPS } from './spec.js';

const norm = (p: string) => p.replace(/^\/(api|v1)(?=\/)/, '').replace(/\{[^}]+\}|:[A-Za-z_]+|<[^>]+>/g, ':p').replace(/\/+$/, '') || '/';
const out: Record<string, unknown> = {};
for (const d of process.argv.slice(2)) {
  const files = readRepoFiles(path.resolve(d));
  const code = analyzeRepo(files, analyzeCode);
  const ops: Record<string, { file: string; handler: string | null; line: number } | null> = {};
  for (const o of SPEC_OPS) {
    const ep = code.endpoints.find((e) => `${e.method} ${norm(e.path)}` === `${o.method} ${norm(o.path)}`);
    ops[o.id] = ep ? { file: ep.repoFile, handler: ep.handler ?? null, line: ep.line } : null;
  }
  out[path.basename(d)] = { files: files.length, endpoints: code.endpoints.length, ops };
}
fs.writeFileSync(path.resolve('../trial/rw/oracle.json'), JSON.stringify(out, null, 1));
console.log(Object.entries(out).map(([k, v]) => `${k}: ${Object.values((v as { ops: Record<string, unknown> }).ops).filter(Boolean).length}/${SPEC_OPS.length}`).join('\n'));
