// Дополнительные проверки: патч ИИ (git apply --check), экспорт ТЗ, скрытые эндпоинты, итоговый docx-отчёт.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const API = 'http://127.0.0.1:4000/api';
const st = JSON.parse(fs.readFileSync('state.json', 'utf8'));
const runs = JSON.parse(fs.readFileSync('result_ai.json', 'utf8'));
const report = runs[runs.length - 1].report;
const login = async (e) => (await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: e, password: 'Archy2026' }) })).json()).token;
const user = await login('ivanov@company.ru');
const call = async (m, u, b) => { const r = await fetch(API + u, { method: m, headers: { Authorization: 'Bearer ' + user, ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; };
const out = {};

// 1. патчи для найденных расхождений по прецедентам
out.patches = [];
for (const it of report.items.filter((x) => x.elementKind === 'USE_CASE' && x.status === 'DISCREPANCY')) {
  const t0 = Date.now();
  const r = await call('POST', `/discrepancies/${it.id}/patch`, {});
  const patch = r.data?.patchCode ?? r.data?.patch ?? '';
  const file = `patch_${it.id}.diff`; fs.writeFileSync(file, patch.endsWith('\n') ? patch : patch + '\n');
  let applies = false, err = '';
  try { execFileSync('git', ['apply', '--check', '--ignore-whitespace', '../' + file], { cwd: 'library-app', stdio: 'pipe' }); applies = true; } catch (e) { err = String(e.stderr ?? e.message).split('\n')[0]; }
  out.patches.push({ element: it.elementTitle, status: r.status, ms: Date.now() - t0, lines: patch.split('\n').length, applies, err, preview: patch.split('\n').slice(0, 14).join('\n') });
}

// 2. экспорт ТЗ при критичном замечании модели
const model = await call('GET', `/projects/${st.projectId}/model-issues`);
out.modelIssues = model.data;
const exp = await call('POST', `/projects/${st.projectId}/export`, { sections: ['introduction', 'usecase-diagram', 'use-cases', 'window-map', 'data-model'], formats: ['docx'] });
out.export = { status: exp.status, body: JSON.stringify(exp.data).slice(0, 300) };
const docId = exp.data?.id ?? exp.data?.docId ?? exp.data?.document?.id;
if (exp.status < 300 && docId) {
  const f = await fetch(API + `/exports/${docId}/download/docx`, { headers: { Authorization: 'Bearer ' + user } });
  const buf = Buffer.from(await f.arrayBuffer()); fs.writeFileSync('ТЗ_экспорт_из_ИС.docx', buf); out.export.savedBytes = buf.length;
}

// 3. скрытые эндпоинты: упомянут ли /admin/purge в отчёте
out.hiddenEndpointReported = JSON.stringify(report).includes('purge');
fs.writeFileSync('extra_checks.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1).slice(0, 4500));
