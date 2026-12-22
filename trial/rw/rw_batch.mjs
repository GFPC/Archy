// Пакетное испытание на чужих реализациях RealWorld. Этапы: base1 (базовый прогон), base2 (повтор для оценки шума), mut (после мутаций).
// Использование: node rw_batch.mjs <base1|base2|mut> [имя репозитория ...]
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mysql = require('../../node_modules/mysql2/promise');
const env = JSON.parse(fs.readFileSync('../../env.local.json', 'utf8'));
const API = 'http://127.0.0.1:4000/api';
const RW = path.resolve('../../.work/rw');
const phase = process.argv[2];
const model = JSON.parse(fs.readFileSync('rw_model.json', 'utf8'));
const oracle = JSON.parse(fs.readFileSync('oracle.json', 'utf8'));
const stateFile = 'rw_state.json';
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
const repos = process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(oracle);

const login = async () => (await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ivanov@company.ru', password: 'Archy2026' }) })).json()).token;
const token = await login();
function call(method, url, body) {
  // node:http без таймаутов: отчёт с ИИ может считаться несколько минут (fetch обрывает ответ через 5 минут)
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(API + url, { method, timeout: 0, headers: { Authorization: 'Bearer ' + token, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let d; try { d = JSON.parse(text); } catch { d = text; } res.statusCode >= 400 ? reject(new Error(`${method} ${url} -> ${res.statusCode} ${text.slice(0, 200)}`)) : resolve(d); });
    });
    req.on('error', reject); if (data) req.write(data); req.end();
  });
}
async function clearLinks(pid) {
  const c = await mysql.createConnection({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME });
  await c.query('DELETE FROM code_links WHERE project_id = ?', [pid]); await c.end();
}
const fileUrl = (p) => { const a = p.replace(/\\/g, '/'); return 'file://' + (a.startsWith('/') ? '' : '/') + a; };
const branchOf = (dir) => execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();

// ---- проект в ИС с моделью RealWorld (один на репозиторий) ----
async function ensureProject(name) {
  if (state[name]) return state[name];
  const llm = { id: JSON.parse(fs.readFileSync('../state.json', 'utf8')).llmId };
  const p = await call('POST', '/projects', { name: `RealWorld: ${name}`, description: 'Conduit API', archPattern: 'LAYERED', backendStack: 'Python / FastAPI', frontendStack: 'Без фронтенда', llmModelId: llm?.id ?? null });
  for (const e of model.entities) await call('POST', `/projects/${p.id}/entities`, e);
  const ucIds = {};
  for (const u of model.useCases) {
    const r = await call('POST', `/projects/${p.id}/use-cases`, { title: u.title, actor: u.actor, preconditions: 'Сервис запущен.', mainScenario: u.main, postcondition: u.post, altScenarios: u.alts, inputFields: u.inp, outputFields: u.out });
    ucIds[u.op] = { id: r.id, code: r.code, title: u.title };
  }
  state[name] = { projectId: p.id, ucIds };
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));
  return state[name];
}

const symbolOf = (ref) => (ref ? ref.slice(ref.indexOf(':') + 1).trim() : '');
const fileOf = (ref) => (ref ? ref.split(':')[0].trim() : null);

async function runOne(name, dir, tag) {
  const st = await ensureProject(name);
  await clearLinks(st.projectId);
  const t0 = Date.now();
  const job = await call('POST', `/projects/${st.projectId}/verification/jobs`, { gitRepoUrl: fileUrl(dir), gitBranch: branchOf(dir) });
  const linkMs = Date.now() - t0;
  const links = job.suggestions.filter((s) => s.codeRef).map((s) => ({ elementKind: s.elementKind, elementId: s.elementId, codeRef: s.codeRef }));
  if (links.length) await call('POST', `/projects/${st.projectId}/code-links`, { links });
  const t1 = Date.now();
  const report = await call('POST', `/projects/${st.projectId}/verification/report`, { jobId: job.jobId });
  const rows = [];
  for (const u of model.useCases) {
    const ucId = st.ucIds[u.op].id;
    const sug = job.suggestions.find((s) => s.elementKind === 'USE_CASE' && s.elementId === ucId);
    const item = report.items.find((i) => i.elementKind === 'USE_CASE' && i.elementId === ucId);
    const exp = oracle[name].ops[u.op];
    const got = sug?.codeRef ?? null;
    const fileOk = exp ? fileOf(got) === exp.file : got === null;
    const symOk = exp ? fileOk && (symbolOf(got).replace(/\(\)$/, '') === exp.handler || symbolOf(got).startsWith(exp.handler ?? '#') || /^(GET|POST|PUT|PATCH|DELETE)\s/.test(symbolOf(got))) : got === null;
    rows.push({ op: u.op, expected: exp, got, source: sug?.source, conf: sug?.aiConfidence, reason: sug?.aiReason, fileOk, symOk, status: item?.status ?? null, pct: item?.compliancePercentage ?? null, details: item?.discrepancyDetails ?? null });
  }
  const res = { name, tag, linkMs, reportMs: Date.now() - t1, ai: job.ai, semantic: report.semantic, undocumented: report.undocumentedEndpoints, index: report.job.complianceIndex, rows };
  fs.writeFileSync(`rw_${tag}_${name}.json`, JSON.stringify(res, null, 1));
  return res;
}

// ---- мутации ----
function planMutations(name) {
  const base = JSON.parse(fs.readFileSync(`rw_base1_${name}.json`, 'utf8'));
  const cand = base.rows.filter((r) => r.status === 'MATCHED' && r.expected?.handler);
  const del = cand.filter((r) => ['create_article', 'delete_comment', 'follow', 'tags', 'favorite'].includes(r.op)).slice(0, 3);
  const rule = cand.filter((r) => !del.includes(r) && ['delete_article', 'update_article', 'register', 'add_comment', 'login', 'update_user'].includes(r.op)).slice(0, 3);
  return [...del.map((r) => ({ id: r.op, kind: 'delete', file: r.expected.file, handler: r.expected.handler })), ...rule.map((r) => ({ id: r.op, kind: 'rule', file: r.expected.file, handler: r.expected.handler }))];
}
function prepareMutant(name) {
  const src = path.join(RW, name), dst = path.join(RW, name + '__mut');
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true });
  const plan = planMutations(name);
  fs.writeFileSync(`rw_plan_${name}.json`, JSON.stringify(plan));
  const applied = JSON.parse(execFileSync('python', ['mutate.py', dst, `rw_plan_${name}.json`], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } }));
  const g = (a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dst, encoding: 'utf8' });
  g(['add', '-A']); g(['commit', '-q', '-m', 'mutants']);
  fs.writeFileSync(`rw_applied_${name}.json`, JSON.stringify(applied, null, 1));
  return dst;
}

async function pool(items, size, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k]); } catch (e) { out[k] = { name: items[k], error: e.message }; console.log('ОШИБКА', items[k], e.message.slice(0, 200)); } } }));
  return out;
}

const results = await pool(repos, 5, async (name) => {
  const t = Date.now();
  const dir = phase === 'mut' ? prepareMutant(name) : path.join(RW, name);
  const r = await runOne(name, dir, phase);
  console.log(`${phase} ${name}: готово за ${Math.round((Date.now() - t) / 1000)} с, индекс ${r.index}%`);
  return r;
});
console.log('Этап', phase, 'завершён:', results.filter((r) => !r.error).length + '/' + repos.length);
