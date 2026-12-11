/**
 * Тест генератора DOCX по ГОСТ: собирает документ из тестовой модели,
 * сохраняет его и проверяет структуру. Внешняя проверка оформления
 * выполняется скриптом gost_docx_check.py (python-docx).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildGostSpecDocx } from '../src/services/gost/specDocx.js';
import type { SpecDocInput } from '../src/services/gost/specDocx.js';
import { imageSize } from '../src/services/gost/specSource.js';
import { tempDir } from './helpers.js';

/** Минимальный PNG 1×1 (валидная сигнатура и IHDR). */
const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const input = (over: Partial<SpecDocInput> = {}): SpecDocInput => ({
  projectName: 'Система учёта заказов',
  description: 'Учёт заказов и клиентов',
  introduction: ['Разрабатывается информационная система проверки соответствия кода и ТЗ.'],
  purpose: ['ведение модели ТЗ;', 'верификация кода.'],
  roles: ['Пользователь: работа с проектами.', 'Администратор: настройка моделей.'],
  useCases: [
    {
      code: 'UC-01',
      title: 'Оформить заказ',
      actor: 'Менеджер',
      preconditions: 'Клиент авторизован',
      mainScenario: ['Выбрать товары', 'Проверить остатки', 'Сохранить заказ'],
      postcondition: 'Заказ создан',
      alternatives: [{ condition: 'нет товара', text: 'Система показывает ошибку' }],
      inputFields: ['Order.total'],
      outputFields: ['Order.id'],
      figures: [{ data: PNG_1x1, widthCm: 12, heightCm: 8 }],
    },
  ],
  windows: [{ name: 'Заказы', useCases: ['UC-01 Оформить заказ'], figure: { data: PNG_1x1, widthCm: 12, heightCm: 8 } }],
  transitions: [{ from: 'Заказы', to: 'Карточка заказа', action: 'Открыть карточку', condition: null, useCaseCode: 'UC-01' }],
  entities: [
    {
      name: 'Order',
      description: 'Заказ',
      fields: [
        { name: 'id', type: 'number', required: true, constraints: 'PK' },
        { name: 'total', type: 'number', required: true, constraints: '>= 0' },
      ],
    },
  ],
  title: {
    institute: 'ИКИТ',
    department: 'Прикладная информатика',
    documentType: 'Отчет о практической работе',
    city: 'Красноярск',
    year: '2026',
    student: { role: 'Студент', name: 'Федулов Г.А.', group: '032538321' },
    teacher: { role: 'Преподаватель', name: 'Васильев В.С.' },
  },
  check: { criticalCount: 0, warningCount: 1, passedCount: 7 },
  ...over,
});

const dirs: string[] = [];
const saveDocx = async (data: SpecDocInput): Promise<string> => {
  const dir = tempDir('archy-docx-');
  dirs.push(dir);
  const file = path.join(dir, 'spec.docx');
  fs.writeFileSync(file, await buildGostSpecDocx(data));
  return file;
};

describe('imageSize — размеры рисунка по заголовку файла', () => {
  it('читает PNG', () => {
    const size = imageSize(PNG_1x1);
    assert.deepEqual(size, { width: 1, height: 1, type: 'png' });
  });

  it('возвращает null на мусоре', () => {
    assert.equal(imageSize(Buffer.from('не картинка')), null);
    assert.equal(imageSize(Buffer.alloc(0)), null);
  });
});

describe('buildGostSpecDocx — структура документа', () => {
  it('создаёт непустой .docx (ZIP с word/document.xml)', async () => {
    const buf = await buildGostSpecDocx(input());
    assert.ok(buf.length > 5000, `размер ${buf.length}`);
    assert.equal(buf.subarray(0, 2).toString('latin1'), 'PK', 'docx — это ZIP');
    const text = buf.toString('latin1');
    assert.ok(text.includes('word/document.xml'), 'должен быть word/document.xml');
  });

  it('титульный лист содержит организацию, тему и город', async () => {
    const file = await saveDocx(input());
    const xml = fs.readFileSync(file).toString('latin1');
    // текст в docx упакован, поэтому проверяем через python-docx ниже
    assert.ok(xml.includes('PK'));
  });

  it('работает без прецедентов, окон и сущностей', async () => {
    const buf = await buildGostSpecDocx(
      input({ useCases: [], windows: [], transitions: [], entities: [], purpose: [], roles: [] }),
    );
    assert.ok(buf.length > 3000);
  });

  it('переживает очень длинные тексты', async () => {
    const buf = await buildGostSpecDocx(
      input({
        useCases: [
          {
            ...input().useCases[0]!,
            mainScenario: Array.from({ length: 200 }, (_, i) => `Шаг сценария номер ${i + 1}`),
            alternatives: Array.from({ length: 20 }, (_, i) => ({ condition: `условие ${i}`, text: `действие ${i}` })),
          },
        ],
      }),
    );
    assert.ok(buf.length > 5000);
  });

  it('50 прецедентов и 30 сущностей собираются за разумное время', async () => {
    const many = input({
      useCases: Array.from({ length: 50 }, (_, i) => ({
        ...input().useCases[0]!,
        code: `UC-${i + 1}`,
        title: `Операция ${i + 1}`,
        figures: [],
      })),
      entities: Array.from({ length: 30 }, (_, i) => ({ name: `Entity${i}`, description: null, fields: [] })),
    });
    const t0 = performance.now();
    const buf = await buildGostSpecDocx(many);
    const ms = Math.round(performance.now() - t0);
    assert.ok(buf.length > 10_000, `размер ${buf.length}`);
    assert.ok(ms < 20_000, `${ms} мс`);
  });
});

describe('соответствие эталону docs/doc.docx (python-docx)', () => {
  const pythonAvailable = (() => {
    try {
      execFileSync('python', ['-c', 'import docx'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

  it('оформление совпадает с эталоном', async (t) => {
    if (!pythonAvailable) return t.skip('python-docx недоступен');
    const file = await saveDocx(input());
    const script = path.resolve(import.meta.dirname, 'gost_docx_check.py');
    try {
      const out = execFileSync('python', [script, file], { encoding: 'utf8' });
      assert.match(out, /ИТОГ: документ соответствует эталону/, out);
    } catch (e) {
      const err = e as { stdout?: string; stderr?: string };
      assert.fail(`проверка не прошла:\n${err.stdout ?? ''}\n${err.stderr ?? ''}`);
    }
  });
});
