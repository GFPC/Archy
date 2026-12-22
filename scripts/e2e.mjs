/**
 * E2E-проверка API Archy по сценариям ТЗ (п. 1.1–1.16).
 * Запуск: node scripts/e2e.mjs [--keep]
 * Требует запущенный сервер (npm run dev -w server).
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.API_URL ?? 'http://127.0.0.1:4000/api';
// file-URL: на Windows абсолютный путь начинается с диска (F:/...), на Linux — со слэша (/home/...),
// поэтому третий слэш добавляется только когда путь не начинается со слэша.
const demoRepoAbs = path.resolve('.work/demo-repo').replace(/\\/g, '/');
const DEMO_REPO = `file://${demoRepoAbs.startsWith('/') ? '' : '/'}${demoRepoAbs}`;

let token = null;
let passed = 0;
let failed = 0;
const failures = [];

function step(name) {
  process.stdout.write(`• ${name} … `);
  return {
    ok(detail = '') {
      passed += 1;
      console.log(`OK${detail ? ` (${detail})` : ''}`);
    },
    fail(error) {
      failed += 1;
      failures.push(`${name}: ${error}`);
      console.log(`FAIL — ${error}`);
    },
  };
}

async function request(method, url, body, { raw = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (raw) return res;
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(data?.message ?? `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data?.error;
    throw err;
  }
  return data;
}

async function expectError(method, url, body, expectedStatus, expectedCode) {
  let res;
  try {
    res = await request(method, url, body);
  } catch (e) {
    if (e.status !== expectedStatus) throw new Error(`ожидался статус ${expectedStatus}, получен ${e.status}: ${e.message}`);
    if (expectedCode && e.code !== expectedCode) throw new Error(`ожидался код ${expectedCode}, получен ${e.code}`);
    return;
  }
  throw new Error(`ожидалась ошибка ${expectedStatus}, запрос выполнен успешно: ${JSON.stringify(res).slice(0, 120)}`);
}

const stamp = Date.now().toString().slice(-6);
const email = `e2e${stamp}@company.ru`;

// ---------- 1.1 Авторизация и регистрация ----------
{
  const s = step('1.1 Регистрация создаёт учётную запись с ролью «Пользователь»');
  try {
    const res = await request('POST', '/auth/register', { fullName: 'Тестовый Пользователь', email, password: 'Archy2026' });
    if (res.user.role !== 'USER') throw new Error(`роль ${res.user.role}`);
    token = res.token;
    s.ok(`id ${res.user.id}`);
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.1 Повторная регистрация того же email отклоняется');
  try {
    await expectError('POST', '/auth/register', { fullName: 'Дубликат', email, password: 'Archy2026' }, 409, 'EMAIL_TAKEN');
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.1 Неверный пароль: «Неверный email или пароль»');
  try {
    await expectError('POST', '/auth/login', { email, password: 'wrong-password' }, 401, 'INVALID_CREDENTIALS');
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- 1.3 Создание проекта ----------
let project = null;
{
  const s = step('1.3 Создание проекта с пустой моделью ТЗ');
  try {
    const options = await request('GET', '/projects/options');
    project = await request('POST', '/projects', {
      name: `E2E проект ${stamp}`,
      description: 'Проект, созданный e2e-скриптом',
      archPattern: 'HEXAGONAL',
      backendStack: options.backendStacks[2],
      frontendStack: options.frontendStacks[0],
    });
    if (project.modelStatus !== 'NOT_STARTED') throw new Error(`статус модели ${project.modelStatus}`);
    s.ok(`проект ${project.id}`);
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.3 Пустое название проекта отклоняется');
  try {
    await expectError('POST', '/projects', { name: '', backendStack: 'Go / Gin', frontendStack: 'React / TypeScript' }, 400);
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- 1.4 Прецеденты + импорт диаграммы ----------
{
  const s = step('1.4 Создание и сохранение прецедента');
  try {
    const uc = await request('POST', `/projects/${project.id}/use-cases`, {
      title: 'Оформление заказа',
      actor: 'Клиент',
      preconditions: 'Клиент авторизован',
      mainScenario: '1. Клиент выбирает товары\n2. Клиент подтверждает заказ',
      postcondition: 'Заказ создан',
      altScenarios: [{ condition: 'Нет товара на складе', text: 'Система сообщает об ошибке' }],
    });
    if (uc.status !== 'FILLED') throw new Error(`статус строки ${uc.status}`);
    const list = await request('GET', `/projects/${project.id}/use-cases`);
    if (list.items.length !== 1) throw new Error('прецедент не сохранён в модели');
    s.ok(`${uc.code}, статус «Заполнен»`);
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.4 Импорт диаграммы PlantUML: прецеденты и акторы добавляются в таблицу');
  try {
    const puml = `@startuml
left to right direction
actor Клиент
actor Диспетчер
rectangle "E2E" {
  Клиент --> (Оформление заказа)
  Диспетчер --> (Назначение курьера)
}
@enduml`;
    const res = await request('POST', `/projects/${project.id}/use-cases/import-diagram`, { puml });
    if (res.added !== 1) throw new Error(`добавлено ${res.added}, ожидался 1 (Оформление заказа уже есть)`);
    const diagram = await request('GET', `/projects/${project.id}/use-cases/diagram`);
    if (!diagram.puml.includes('@startuml')) throw new Error('диаграмма не построена');
    s.ok(`добавлено ${res.added}, пропущено ${res.skipped}`);
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.4 Некорректный файл диаграммы отклоняется');
  try {
    await expectError('POST', `/projects/${project.id}/use-cases/import-diagram`, { puml: 'не диаграмма' }, 400);
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- 1.7 Модель данных ----------
{
  const s = step('1.7 Сущность с полями и ограничениями');
  try {
    await request('POST', `/projects/${project.id}/entities`, {
      name: 'Order',
      description: 'Заказ',
      fields: [
        { name: 'id', type: 'uuid', required: true, constraints: 'уникальное' },
        { name: 'status', type: 'enum', required: true, constraints: 'Новый, Оплачен' },
      ],
    });
    const dupe = request('POST', `/projects/${project.id}/entities`, { name: 'Order', fields: [] });
    await dupe.then(
      () => {
        throw new Error('дубликат не отклонён');
      },
      () => undefined,
    );
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- 1.5 Окна ----------
let windowId = null;
{
  const s = step('1.5 Окно с макетом PNG и связью с прецедентом');
  try {
    const list = await request('GET', `/projects/${project.id}/use-cases`);
    const uc = list.items[0];
    const png = fs.readFileSync('docs/assets/screens/05.png');
    const form = new FormData();
    form.append('image', new Blob([png], { type: 'image/png' }), 'order-form.png');
    form.append('name', 'Форма заказа');
    form.append('useCaseIds', JSON.stringify([uc.id]));
    const res = await fetch(`${BASE}/projects/${project.id}/windows`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const win = await res.json();
    if (!res.ok) throw new Error(win.message);
    if (!win.imageUrl) throw new Error('макет не прикреплён');
    windowId = win.id;
    s.ok(`окно ${win.id}, макет ${win.imageUrl}`);
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.5 Неподдерживаемый формат файла отклоняется');
  try {
    const form = new FormData();
    form.append('image', new Blob([Buffer.from('not an image')], { type: 'text/plain' }), 'file.txt');
    form.append('name', 'Плохое окно');
    const res = await fetch(`${BASE}/projects/${project.id}/windows`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    if (res.ok) throw new Error('файл txt принят как макет');
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- 1.6 Переходы ----------
{
  const s = step('1.6 Переход между окнами без действия отклоняется');
  try {
    const windows = await request('GET', `/projects/${project.id}/windows`);
    const first = windows.items[0];
    const second = await (async () => {
      const form = new FormData();
      form.append('image', new Blob([fs.readFileSync('docs/assets/screens/06.png')], { type: 'image/png' }), 'orders.png');
      form.append('name', 'Список заказов');
      form.append('useCaseIds', JSON.stringify([]));
      const res = await fetch(`${BASE}/projects/${project.id}/windows`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      return res.json();
    })();

    await expectError(
      'POST',
      `/projects/${project.id}/transitions`,
      { fromWindowId: first.id, toWindowId: second.id, action: '' },
      400,
    );
    const tr = await request('POST', `/projects/${project.id}/transitions`, {
      fromWindowId: first.id,
      toWindowId: second.id,
      action: 'Кнопка «К списку»',
      condition: 'Заказ сохранён',
    });
    if (!tr.id) throw new Error('переход не создан');
    s.ok(`переход ${tr.fromWindowName} → ${tr.toWindowName}`);
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- 1.8 Проверка полноты ----------
let orphanWindow = null;
{
  const s = step('1.8 Проверка полноты: недостижимое окно отмечено как критичное');
  try {
    // окно без переходов — недостижимо по карте
    const form = new FormData();
    form.append('image', new Blob([fs.readFileSync('docs/assets/screens/07.png')], { type: 'image/png' }), 'orphan.png');
    form.append('name', 'Окно без переходов');
    form.append('useCaseIds', JSON.stringify([]));
    const res = await fetch(`${BASE}/projects/${project.id}/windows`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    orphanWindow = await res.json();

    const check = await request('POST', `/projects/${project.id}/check`);
    const crit = check.check.items.filter((i) => i.status === 'CRITICAL');
    if (!crit.some((i) => i.key === 'windows-reachable')) {
      throw new Error(`недостижимое окно не отмечено: критичных ${check.check.criticalCount}`);
    }
    s.ok(`критичных ${check.check.criticalCount}`);
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.8 При критичных замечаниях экспорт блокируется');
  try {
    await expectError(
      'POST',
      `/projects/${project.id}/export`,
      { sections: ['introduction'], formats: ['md'] },
      422,
      'MODEL_HAS_CRITICAL',
    );
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- 1.9 Генерация каркаса ----------
{
  const s = step('1.9 Генерация каркаса заблокирована при неполной модели');
  try {
    const list = await request('GET', `/projects/${project.id}/use-cases`);
    await expectError(
      'POST',
      `/projects/${project.id}/scaffold/generate`,
      { useCaseIds: [list.items[0].id], force: true, useLlm: false },
      422,
      'MODEL_INCOMPLETE',
    );
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- доводим модель до READY ----------
{
  const s = step('1.6/1.8 Достижимость: добавляем переход в первое окно, модель становится READY');
  try {
    const windows = await request('GET', `/projects/${project.id}/windows`);
    const list = await request('GET', `/projects/${project.id}/use-cases`);
    // соединяем все окна в цепочку и связываем с прецедентами
    for (let i = 0; i < windows.items.length - 1; i += 1) {
      await request('POST', `/projects/${project.id}/transitions`, {
        fromWindowId: windows.items[i].id,
        toWindowId: windows.items[i + 1].id,
        action: `Переход ${i + 1}`,
        useCaseId: list.items[0].id,
      });
    }
    for (const w of windows.items) {
      await request('PUT', `/windows/${w.id}`, { useCaseIds: list.items.map((u) => u.id) });
    }
    const trs = await request('GET', `/projects/${project.id}/transitions`);
    for (const t of trs.items) {
      await request('PUT', `/transitions/${t.id}`, { useCaseId: list.items[0].id });
    }
    void orphanWindow;
    const res = await request('POST', `/projects/${project.id}/check`);
    if (res.modelStatus !== 'READY') {
      const critMsg = res.check.items
        .filter((i) => i.status !== 'PASS')
        .map((i) => `${i.title}: ${i.message}`)
        .join('; ');
      throw new Error(`статус ${res.modelStatus}; ${critMsg}`);
    }
    s.ok('модель READY');
  } catch (e) {
    s.fail(e.message);
  }
}

{
  const s = step('1.9 Генерация каркаса (базовый генератор) и скачивание ZIP');
  try {
    const list = await request('GET', `/projects/${project.id}/use-cases`);
    const res = await request('POST', `/projects/${project.id}/scaffold/generate`, {
      useCaseIds: list.items.map((u) => u.id),
      force: true,
      useLlm: false,
    });
    if (res.items.length < 5) throw new Error(`сгенерировано ${res.items.length} файлов`);
    const zip = await request('GET', `/projects/${project.id}/scaffold/download`, undefined, { raw: true });
    const buf = Buffer.from(await zip.arrayBuffer());
    if (buf.subarray(0, 2).toString() !== 'PK') throw new Error('ZIP повреждён');
    s.ok(`${res.items.length} файлов, ZIP ${buf.length} байт`);
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.9 Файл каркаса редактируется, повторная генерация требует подтверждения');
  try {
    const files = await request('GET', `/projects/${project.id}/files`);
    const file = files.items.find((f) => f.path.endsWith('.ts')) ?? files.items[0];
    const full = await request('GET', `/files/${file.id}`);
    await request('PUT', `/files/${file.id}`, { content: `${full.content}\n// правка\n` });
    const list = await request('GET', `/projects/${project.id}/use-cases`);
    await expectError(
      'POST',
      `/projects/${project.id}/scaffold/generate`,
      { useCaseIds: list.items.map((u) => u.id), force: false, useLlm: false },
      409,
      'HAS_MODIFIED_FILES',
    );
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- 1.14 Экспорт ----------
{
  const s = step('1.14 Экспорт ТЗ в Word, PDF и Markdown');
  try {
    const doc = await request('POST', `/projects/${project.id}/export`, {
      sections: ['introduction', 'usecase-diagram', 'use-cases', 'window-map', 'data-model'],
      formats: ['docx', 'pdf', 'md'],
    });
    for (const format of ['docx', 'pdf', 'md']) {
      const res = await request('GET', `/exports/${doc.id}/download/${format}`, undefined, { raw: true });
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 500) throw new Error(`${format}: файл слишком мал`);
      if (format === 'pdf' && buf.subarray(0, 4).toString() !== '%PDF') throw new Error('PDF повреждён');
      if (format === 'docx' && buf.subarray(0, 2).toString() !== 'PK') throw new Error('DOCX повреждён');
    }
    s.ok(`документ ${doc.id}, ${doc.pageCount} стр.`);
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- 1.10–1.12 Верификация ----------
let job = null;
{
  const s = step('1.10 Запуск верификации по Git-репозиторию');
  try {
    if (!fs.existsSync(path.resolve('.work/demo-repo'))) throw new Error('нет .work/demo-repo (создайте: node scripts/make-demo-repo.mjs)');
    const res = await request('POST', `/projects/${project.id}/verification/jobs`, {
      gitRepoUrl: DEMO_REPO,
      gitBranch: 'main',
      checkUseCases: true,
      checkWindowsRoutes: true,
      checkDtoValidation: true,
      checkHiddenEndpoints: true,
      checkEdgeExceptions: true,
    });
    job = res.jobId;
    if (!res.suggestions.length) throw new Error('пары не предложены');
    s.ok(`задача ${job}, найдено файлов ${res.detected.files}, пар ${res.suggestions.length}`);
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.10 Недоступный репозиторий отклоняется понятной ошибкой');
  try {
    await expectError(
      'POST',
      `/projects/${project.id}/verification/jobs`,
      { gitRepoUrl: 'https://example.invalid/no-such-repo.git', gitBranch: 'main' },
      422,
      'VERIFICATION_FAILED',
    );
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.11 Подтверждение пар «элемент модели — элемент кода»');
  try {
    const links = await request('GET', `/projects/${project.id}/code-links`);
    const withRef = links.items.filter((l) => l.codeRef);
    if (!withRef.length) throw new Error('нет предложенных пар');
    await request('POST', `/projects/${project.id}/code-links`, {
      links: withRef.map((l) => ({ elementKind: l.elementKind, elementId: l.elementId, codeRef: l.codeRef })),
    });
    const after = await request('GET', `/projects/${project.id}/code-links`);
    const confirmed = after.items.filter((l) => l.confirmed).length;
    if (confirmed === 0) throw new Error('пары не подтверждены');
    s.ok(`подтверждено ${confirmed}`);
  } catch (e) {
    s.fail(e.message);
  }
}
let report = null;
{
  const s = step('1.12 Построение отчёта: индекс соответствия, матрица, диаграмма классов');
  try {
    report = await request('POST', `/projects/${project.id}/verification/report`, { jobId: job });
    if (report.job.complianceIndex === null) throw new Error('индекс соответствия не рассчитан');
    if (!report.job.classesPuml?.includes('@startuml')) throw new Error('PlantUML-диаграмма не сформирована');
    if (!report.items.length) throw new Error('матрица пуста');
    s.ok(`индекс ${report.job.complianceIndex}%, элементов ${report.items.length}`);
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.12 Патч кода по расхождению и отчёт в Word');
  try {
    const discrepancy = report.items.find((i) => i.status !== 'MATCHED');
    if (!discrepancy) throw new Error('в матрице нет расхождений');
    const patch = await request('POST', `/discrepancies/${discrepancy.id}/patch`);
    if (!patch.patch.includes('---')) throw new Error('патч не в формате diff');
    const docx = await request('GET', `/projects/${project.id}/verification/report.docx`, undefined, { raw: true });
    const buf = Buffer.from(await docx.arrayBuffer());
    if (buf.subarray(0, 2).toString() !== 'PK') throw new Error('отчёт Word повреждён');
    s.ok(`diff ${patch.patch.length} символов, Word ${buf.length} байт`);
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- 1.13 Обратное проектирование ----------
{
  const s = step('1.13 Обратное проектирование требует подтверждения при непустой модели');
  try {
    await expectError(
      'POST',
      `/projects/${project.id}/reverse-engineering/analyze`,
      { gitRepoUrl: DEMO_REPO, gitBranch: 'main' },
      409,
      'MODEL_NOT_EMPTY',
    );
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('1.13 Анализ кода и добавление элементов в модель без дублирования');
  try {
    const analysis = await request('POST', `/projects/${project.id}/reverse-engineering/analyze`, {
      gitRepoUrl: DEMO_REPO,
      gitBranch: 'main',
      force: true,
    });
    const res = await request('POST', `/projects/${project.id}/reverse-engineering/apply`, {
      gitRepoUrl: DEMO_REPO,
      gitBranch: 'main',
      force: true,
      restore: { useCases: true, windows: true, transitions: true, dataModel: true, apiSpec: false },
    });
    const again = await request('POST', `/projects/${project.id}/reverse-engineering/apply`, {
      gitRepoUrl: DEMO_REPO,
      gitBranch: 'main',
      force: true,
      restore: { useCases: true, windows: true, transitions: true, dataModel: true, apiSpec: false },
    });
    if (again.added.entities !== 0) throw new Error('повторный анализ продублировал сущности');
    s.ok(`эндпоинтов ${analysis.detected.endpoints}, добавлено сущностей ${res.added.entities}, окон ${res.added.windows}`);
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- доступ и роли ----------
{
  const s = step('Права: проекты другого пользователя недоступны');
  const userToken = token;
  try {
    const other = await request('POST', '/auth/register', {
      fullName: 'Другой Пользователь',
      email: `other${stamp}@company.ru`,
      password: 'Archy2026',
    });
    token = other.token;
    await expectError('GET', `/projects/${project.id}`, undefined, 403);
    if (other.user.role !== 'USER') throw new Error('роль нового пользователя не USER');
    s.ok();
  } catch (e) {
    s.fail(e.message);
  } finally {
    token = userToken;
  }
}

// ---------- 1.15/1.16 LLM ----------
{
  const s = step('1.15 Настройки LLM доступны только администратору');
  const userToken = token;
  try {
    await expectError('GET', '/llm/models', undefined, 403);
    s.ok();
  } catch (e) {
    s.fail(e.message);
  } finally {
    token = userToken;
  }
}
{
  const s = step('1.16 Мониторинг: исправление «обновить шаблон запросов»');
  try {
    const userToken = token;
    const admin = await request('POST', '/auth/login', { email: 'admin@company.ru', password: 'Archy2026' });
    token = admin.token;
    const monitoring = await request('GET', '/llm/monitoring');
    const target = monitoring.models[0];
    const fix = await request('POST', '/llm/monitoring/fix', {
      modelId: target.id,
      fixType: 'UPDATE_PROMPT_TEMPLATE',
      promptTemplateVersion: '9.9.9',
    });
    if (fix.status !== 'APPLIED') throw new Error('исправление не применено');
    const after = await request('GET', '/llm/monitoring');
    if (after.models.find((m) => m.id === target.id)?.promptTemplateVersion !== '9.9.9') {
      throw new Error('версия шаблона не обновлена');
    }
    token = userToken;
    s.ok(`модель ${target.providerName}, версия 9.9.9`);
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- переименование прецедента: уникальность и устаревание артефактов ----------
{
  const s = step('Код и название прецедента при правке уникальны, пустой код отклоняется');
  try {
    let list = (await request('GET', `/projects/${project.id}/use-cases`)).items;
    if (list.length < 2) {
      await request('POST', `/projects/${project.id}/use-cases`, { title: 'Второй прецедент', actor: 'Клиент' });
      list = (await request('GET', `/projects/${project.id}/use-cases`)).items;
    }
    const [a, b] = list;
    await expectError('PUT', `/use-cases/${a.id}`, { code: b.code.toLowerCase() }, 409, 'CONFLICT');
    await expectError('PUT', `/use-cases/${a.id}`, { title: b.title.toUpperCase() }, 409, 'CONFLICT');
    await expectError('PUT', `/use-cases/${a.id}`, { code: '   ' }, 400);
    // собственные код и название не считаются дублем
    await request('PUT', `/use-cases/${a.id}`, { code: a.code, title: a.title });
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}
{
  const s = step('Смена названия помечает каркас, проверку кода и диаграмму; пересоздание снимает пометки');
  try {
    await request('POST', `/projects/${project.id}/use-cases/diagram/rebuild`, {});
    const fresh = await request('GET', `/projects/${project.id}`);
    if (fresh.stale.exportDiagram) throw new Error('после пересборки диаграмма помечена устаревшей');

    const uc = (await request('GET', `/projects/${project.id}/use-cases`)).items[0];
    const statusBefore = fresh.modelStatus;
    await request('PUT', `/use-cases/${uc.id}`, { title: `${uc.title} (уточнено)` });

    const after = await request('GET', `/projects/${project.id}`);
    if (!after.stale.exportDiagram) throw new Error('диаграмма в экспорте не помечена устаревшей');
    if (after.scaffoldingStatus === 'GENERATED' && !after.stale.scaffold) throw new Error('каркас не помечен устаревшим');
    if (after.verificationRate !== null && !after.stale.verification) throw new Error('проверка кода не помечена устаревшей');
    if (after.modelStatus !== statusBefore) throw new Error(`смена названия изменила статус модели: ${statusBefore} -> ${after.modelStatus}`);

    await request('POST', `/projects/${project.id}/use-cases/diagram/rebuild`, {});
    const rebuilt = await request('GET', `/projects/${project.id}`);
    if (rebuilt.stale.exportDiagram) throw new Error('пометка диаграммы не снята после пересборки');
    if (!rebuilt.usecasePuml.includes('(уточнено)')) throw new Error('новое название не попало в диаграмму');
    s.ok(`каркас: ${after.stale.scaffold ? 'устарел' : 'не строился'}, проверка: ${after.stale.verification ? 'устарела' : 'не строилась'}`);
  } catch (e) {
    s.fail(e.message);
  }
}

// ---------- уборка ----------
if (!process.argv.includes('--keep')) {
  const s = step('Уборка: удаление тестового проекта');
  try {
    await request('DELETE', `/projects/${project.id}`);
    s.ok();
  } catch (e) {
    s.fail(e.message);
  }
}

console.log(`\nИтог: пройдено ${passed}, провалено ${failed}`);
if (failures.length) {
  console.log('\nОшибки:');
  for (const f of failures) console.log(` - ${f}`);
  process.exitCode = 1;
}
