// Перенос ТЗ из model.json (источник docx) в ИС тем же API, которым пользуется среда разработки ТЗ.
import fs from 'node:fs';
const API = 'http://127.0.0.1:4000/api';
const KEY = process.env.PLUSVIBE_KEY;
const m = JSON.parse(fs.readFileSync('model.json', 'utf8'));
async function call(method, url, token, body, form) {
  const res = await fetch(API + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: form ?? (body ? JSON.stringify(body) : undefined) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${text.slice(0, 300)}`);
  return data;
}
const login = (email) => call('POST', '/auth/login', null, { email, password: 'Archy2026' }).then((r) => r.token);
const admin = await login('admin@company.ru'), user = await login('ivanov@company.ru');

// 1. языковая модель (ключ уходит только в хранилище ИС, в файлы не пишется)
let models = (await call('GET', '/llm/models', admin)).items ?? [];
let llm = models.find((x) => x.modelCode === 'deepseek-v4.1-flash-1214');
if (!llm) llm = await call('POST', '/llm/models', admin, { providerName: 'PlusVibe', modelName: 'DeepSeek V4.1 Flash', modelCode: 'deepseek-v4.1-flash-1214', apiBaseUrl: 'https://plusvibeapi.ru/v1', temperature: 0, maxContextTokens: 128000 });
await call('PUT', `/llm/models/${llm.id}`, admin, { apiKey: KEY, temperature: 0 });
const health = await call('POST', `/llm/models/${llm.id}/check`, admin, {});
console.log('LLM', llm.id, JSON.stringify(health));

// 2. проект
const project = await call('POST', '/projects', user, { name: m.project.name + ' ' + new Date().toISOString().slice(11, 19), description: m.project.description, archPattern: 'LAYERED', backendStack: 'Python / FastAPI', frontendStack: 'React / TypeScript', llmModelId: llm.id });
const pid = project.id; console.log('project', pid);

// 3. сущности, прецеденты, окна, переходы
for (const e of m.entities) await call('POST', `/projects/${pid}/entities`, user, e);
const ucId = {};
for (const u of m.useCases) {
  const r = await call('POST', `/projects/${pid}/use-cases`, user, { title: u.title, actor: u.actor, preconditions: u.pre, mainScenario: u.main, postcondition: u.post, altScenarios: u.alts, inputFields: u.in, outputFields: u.out });
  ucId[u.key] = r.id;
}
const winId = {};
for (const [i, w] of m.windows.entries()) {
  const fd = new FormData();
  fd.append('name', w.name); fd.append('useCaseIds', JSON.stringify(w.uc.map((k) => ucId[k])));
  fd.append('image', new Blob([fs.readFileSync(`mockups/${i + 1}.png`)], { type: 'image/png' }), `${i + 1}.png`);
  winId[w.name] = (await call('POST', `/projects/${pid}/windows`, user, null, fd)).id;
}
for (const t of m.transitions) await call('POST', `/projects/${pid}/transitions`, user, { fromWindowId: winId[t.from], toWindowId: winId[t.to], action: t.action, useCaseId: ucId[t.uc] });

// 4. проверка полноты модели
const check = await call('POST', `/projects/${pid}/check`, user, {});
console.log('model check', JSON.stringify(check).slice(0, 600));
fs.writeFileSync('state.json', JSON.stringify({ projectId: pid, llmId: llm.id, ucId, winId }, null, 2));
