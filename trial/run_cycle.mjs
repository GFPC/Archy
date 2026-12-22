// Полный цикл проверки: верификация репозитория -> сопоставление -> отчёт -> сверка с эталоном (ground_truth.json).
// Режимы: heuristic (без ИИ), ai (ИИ-линковка). Использование: node run_cycle.mjs <heuristic|ai> [повторов]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const mysql = require('../node_modules/mysql2/promise');
const env = JSON.parse(fs.readFileSync('../env.local.json', 'utf8'));
async function clearLinks(pid) {
  const c = await mysql.createConnection({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME });
  await c.query('DELETE FROM code_links WHERE project_id = ?', [pid]); await c.end();
}

const API = 'http://127.0.0.1:4000/api';
const mode = process.argv[2] ?? 'ai';
const repeats = Number(process.argv[3] ?? 1);
const st = JSON.parse(fs.readFileSync('state.json', 'utf8'));
const truth = JSON.parse(fs.readFileSync('ground_truth.json', 'utf8'));
const repoPath = path.resolve('library-app').replace(/\\/g, '/');
const repoUrl = 'file://' + (repoPath.startsWith('/') ? '' : '/') + repoPath;

async function call(method, url, token, body) {
  const res = await fetch(API + url, { method, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${text.slice(0, 300)}`);
  return data;
}
const login = async (e) => (await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: e, password: 'Archy2026' }) })).json()).token;
const user = await login('ivanov@company.ru');
const pid = st.projectId;

// режим: привязать или отвязать языковую модель проекта
const proj = await call('GET', `/projects/${pid}`, user);
await call('PATCH', `/projects/${pid}`, user, {
  name: proj.name, description: proj.description, archPattern: proj.archPattern, backendStack: proj.backendStack, frontendStack: proj.frontendStack,
  llmModelId: mode === 'ai' ? st.llmId : null,
});

const norm = (s) => s.replace(/^UC-\d+\s*/i, '').replace(/\s*(→|->)\s*/g, ' → ').trim();
function truthOf(kind, title) {
  const t = truth[kind] ?? {};
  const key = Object.keys(t).find((k) => norm(title) === k || norm(title).endsWith(k) || title.includes(k));
  return key ? { key, ...t[key] } : null;
}
const fileOf = (ref) => (ref ? ref.split(':')[0].trim() : null);

const runs = [];
for (let i = 0; i < repeats; i += 1) {
  await clearLinks(pid);
  const t0 = Date.now();
  const job = await call('POST', `/projects/${pid}/verification/jobs`, user, { gitRepoUrl: repoUrl, gitBranch: 'main' });
  const linkMs = Date.now() - t0;
  // качество линковки
  const rows = [];
  for (const s of job.suggestions) {
    const tr = truthOf(s.elementKind, s.elementTitle);
    if (!tr) { rows.push({ ...s, tr: null, ok: null }); continue; }
    const got = fileOf(s.codeRef);
    let ok;
    if (s.elementKind === 'TRANSITION') ok = null; // у переходов нет единого эталонного файла
    else if (tr.ref === null) ok = got === null;
    else ok = got === tr.ref;
    rows.push({ ...s, tr, ok });
  }
  // пользователь принимает всё, что предложено (худший случай «нажал подтвердить всё»)
  const links = job.suggestions.filter((s) => s.codeRef).map((s) => ({ elementKind: s.elementKind, elementId: s.elementId, codeRef: s.codeRef }));
  await call('POST', `/projects/${pid}/code-links`, user, { links });
  const t1 = Date.now();
  const report = await call('POST', `/projects/${pid}/verification/report`, user, { jobId: job.jobId });
  runs.push({ job, rows, report, linkMs, reportMs: Date.now() - t1 });
}
fs.writeFileSync(`result_${mode}.json`, JSON.stringify(runs, null, 1));

// ---- вывод ----
const first = runs[0];
console.log(`\n=== режим: ${mode} | запусков: ${repeats} | линковка ${first.linkMs} мс, отчёт ${first.reportMs} мс ===`);
if (first.job.ai) console.log('ИИ:', JSON.stringify(first.job.ai));
let linkable = 0, linkOk = 0;
for (const r of first.rows) {
  if (r.ok !== null) { linkable += 1; if (r.ok) linkOk += 1; }
  console.log(`${r.ok === null ? ' - ' : r.ok ? ' + ' : ' X '}${r.elementKind.padEnd(10)} ${r.elementTitle.slice(0, 46).padEnd(46)} -> ${r.codeRef ?? '—'} [${r.source ?? 'h'}${r.aiConfidence != null ? ' ' + r.aiConfidence : ''}]${r.aiReason ? ' «' + r.aiReason.slice(0, 70) + '»' : ''}`);
}
console.log(`Точность линковки (без переходов): ${linkOk}/${linkable}`);

// ---- сверка вердикта ИС с эталоном ----
const EXPECT = { OK: 'MATCHED', DEFECT: 'DISCREPANCY', MISSING: 'NOT_IMPLEMENTED' };
function score(run) {
  const out = { exact: 0, total: 0, faults: 0, faultsFound: 0, faultsExact: 0, ok: 0, falseAlarms: 0, rows: [] };
  for (const it of run.report.items) {
    const tr = truthOf(it.elementKind, it.elementTitle);
    if (!tr) { out.rows.push({ it, tr: null }); continue; }
    const exp = EXPECT[tr.truth]; out.total += 1;
    const hit = it.status === exp; if (hit) out.exact += 1;
    if (tr.truth === 'OK') { out.ok += 1; if (it.status !== 'MATCHED') out.falseAlarms += 1; }
    else { out.faults += 1; if (it.status !== 'MATCHED') out.faultsFound += 1; if (hit) out.faultsExact += 1; }
    out.rows.push({ it, tr, exp, hit });
  }
  return out;
}
const sc = score(first);
if (first.report.parsers) console.log('Парсеры:', JSON.stringify(first.report.parsers), '| эндпоинты вне ТЗ:', JSON.stringify(first.report.undocumentedEndpoints));
if (first.report.semantic) console.log('Смысловая проверка ИИ:', JSON.stringify(first.report.semantic));
console.log(`\nОтчёт ИС: индекс соответствия ${first.report.job.complianceIndex}%, элементов ${first.report.job.totals.total}: соответствует ${first.report.job.totals.matched}, расхождений ${first.report.job.totals.discrepant}, не реализовано ${first.report.job.totals.missing}`);
for (const r of sc.rows) if (r.tr) console.log(`${r.hit ? ' + ' : ' X '}${r.it.elementKind.padEnd(10)} ${r.it.elementTitle.slice(0, 44).padEnd(44)} эталон ${r.exp.padEnd(15)} ИС ${r.it.status.padEnd(15)} ${r.it.discrepancyDetails ? '| ' + r.it.discrepancyDetails.slice(0, 80).replace(/\n/g, ' ') : ''}`);
console.log(`Статус совпал с эталоном: ${sc.exact}/${sc.total}; дефектов найдено (любой не-MATCHED): ${sc.faultsFound}/${sc.faults}, точный тип: ${sc.faultsExact}/${sc.faults}; ложных тревог на исправных: ${sc.falseAlarms}/${sc.ok}`);
if (runs.length > 1) {
  const key = (r) => r.rows.map((x) => `${x.elementKind}:${x.elementId}=${x.codeRef ?? ''}`);
  const base = key(runs[0]); let same = 0;
  for (const r of runs.slice(1)) same += key(r).filter((k, i) => k === base[i]).length;
  console.log(`Повторяемость линковки: ${same}/${base.length * (runs.length - 1)} совпадений с первым запуском`);
  console.log('Время линковки по запускам, мс:', runs.map((r) => r.linkMs).join(', '));
}
fs.writeFileSync(`score_${mode}.json`, JSON.stringify({ mode, ...Object.fromEntries(Object.entries(sc).filter(([k]) => k !== 'rows')), linkOk, linkable, linkMs: runs.map((r) => r.linkMs), ai: runs.map((r) => r.job.ai), semantic: runs.map((r) => r.report.semantic), undocumented: runs.map((r) => r.report.undocumentedEndpoints), reportMs: runs.map((r) => r.reportMs) }, null, 1));
