import path from 'node:path';
import { readRepoFiles } from '../../server/src/services/repo.js';
import { analyzeCode } from '../../server/src/services/codeAnalysis.js';
import { analyzeRepo } from '../../server/src/services/astAnalysis.js';
import { SPEC_OPS } from './spec.js';

const norm = (p: string) =>
  p.replace(/^\/(api|v1)(?=\/)/, '').replace(/\{[^}]+\}|:[A-Za-z_]+|<[^>]+>/g, ':p').replace(/\/+$/, '') || '/';
const dirs = process.argv.slice(2);
for (const d of dirs) {
  const files = readRepoFiles(path.resolve(d));
  const code = analyzeRepo(files, analyzeCode);
  const eps = code.endpoints.map((e) => `${e.method} ${norm(e.path)}`);
  const have = SPEC_OPS.filter((o) => eps.includes(`${o.method} ${norm(o.path)}`));
  console.log(`\n${path.basename(d)}: файлов ${files.length}, эндпоинтов ${code.endpoints.length}, парсеры py=${code.ast?.python} ts=${code.ast?.typescript}, ошибки ${code.ast?.errors.length}`);
  console.log(`  операций спецификации найдено: ${have.length}/${SPEC_OPS.length}; нет: ${SPEC_OPS.filter((o) => !have.includes(o)).map((o) => `${o.method} ${o.path}`).join(', ') || '—'}`);
  console.log(`  лишние: ${eps.filter((e) => !SPEC_OPS.some((o) => `${o.method} ${norm(o.path)}` === e)).slice(0, 8).join(', ') || '—'}`);
}
