/**
 * Сторож текста интерфейса: не даёт вернуть в GUI рекламные формулировки
 * и жаргон, которые ничего не сообщают пользователю.
 *
 * Проверяются только строковые литералы и текст разметки в web/src:
 * комментарии в коде исключаются, чтобы не мешать описанию реализации.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

const WEB_SRC = path.resolve(import.meta.dirname, '..', '..', 'web', 'src');

/** Запрещённые формулировки: реклама, жаргон, англицизмы в интерфейсе. */
const BANNED: { pattern: RegExp; reason: string }[] = [
  { pattern: /искусственн\w*\s+интеллект/i, reason: 'рекламная формулировка про ИИ' },
  { pattern: /нейросет/i, reason: 'жаргон про нейросети' },
  { pattern: /\bИИ\b/, reason: 'сокращение «ИИ» вместо точного термина' },
  { pattern: /\bLLM\b/, reason: 'англицизм LLM вместо «языковая модель»' },
  { pattern: /умн(ый|ая|ое|ые|о)\b/i, reason: 'рекламное «умный»' },
  { pattern: /маги\w*/i, reason: 'рекламное «магия»' },
  { pattern: /мгновенн/i, reason: 'рекламное «мгновенно»' },
  { pattern: /за секунд/i, reason: 'обещание скорости без замера' },
  { pattern: /без усилий|из коробки|под ключ/i, reason: 'рекламный оборот' },
  { pattern: /инновацион|передов\w+\s+технолог|прорывн/i, reason: 'рекламное превосходство' },
  { pattern: /бесшовн|эффективн\w+\s+решени/i, reason: 'рекламный оборот' },
  { pattern: /просто нажмите|всего в один клик|легко и просто/i, reason: 'рекламный призыв' },
  { pattern: /революцион|уникальн\w+\s+(возможност|решени)/i, reason: 'рекламное превосходство' },
  { pattern: /мощн\w+\s+(инструмент|платформ|движок)/i, reason: 'рекламное превосходство' },
];

/** Собирает файлы интерфейса. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(tsx?|ts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** Убирает комментарии, чтобы проверялся только видимый пользователю текст. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('текст интерфейса без рекламных формулировок', () => {
  const files = sourceFiles(WEB_SRC);

  it('найдены файлы интерфейса', () => {
    assert.ok(files.length > 15, `файлов ${files.length}`);
  });

  for (const { pattern, reason } of BANNED) {
    it(`нет формулировки ${pattern} (${reason})`, () => {
      const hits: string[] = [];
      for (const file of files) {
        const text = stripComments(fs.readFileSync(file, 'utf8'));
        const lines = text.split(/\r?\n/);
        lines.forEach((line, i) => {
          if (pattern.test(line)) hits.push(`${path.relative(WEB_SRC, file)}:${i + 1}: ${line.trim().slice(0, 100)}`);
        });
      }
      assert.deepEqual(hits, [], `найдено:\n${hits.join('\n')}`);
    });
  }

  it('заголовки экранов описывают раздел, а не расхваливают продукт', () => {
    const allowed = new Set([
      'Проекты',
      'Прецеденты',
      'Макеты окон',
      'Карта переходов',
      'Модель данных',
      'Проверка полноты модели ТЗ',
      'Генерация каркаса проекта',
      'Верификация кода по ТЗ',
      'Обратное проектирование',
      'Экспорт ТЗ',
      'Настройки языковых моделей',
      'Мониторинг моделей',
      'Archy',
    ]);
    const found: string[] = [];
    for (const file of files) {
      const text = stripComments(fs.readFileSync(file, 'utf8'));
      for (const m of text.matchAll(/<h1[^>]*>\s*([^<{]+?)\s*<\/h1>/g)) found.push(m[1]!.trim());
    }
    const unknown = found.filter((h) => !allowed.has(h));
    assert.deepEqual(unknown, [], `неожиданные заголовки: ${unknown.join(', ')}`);
    assert.ok(found.length >= 12, `заголовков ${found.length}`);
  });

  it('подзаголовки экранов короче 120 символов', () => {
    const tooLong: string[] = [];
    for (const file of files) {
      const text = stripComments(fs.readFileSync(file, 'utf8'));
      // className="sub">текст</div> в одну строку
      for (const m of text.matchAll(/className="sub"[^>]*>\s*([^<{]{1,400}?)\s*</g)) {
        const value = m[1]!.trim();
        if (value.length > 120) tooLong.push(`${path.relative(WEB_SRC, file)}: ${value.slice(0, 80)}…`);
      }
    }
    assert.deepEqual(tooLong, [], `слишком длинные подзаголовки:\n${tooLong.join('\n')}`);
  });

  it('нет пояснялок-подзаголовков под заголовками разделов', () => {
    // .sub под h1 дублировал название раздела («Загрузите макет PNG или JPG…»)
    const found: string[] = [];
    for (const file of files) {
      const text = stripComments(fs.readFileSync(file, 'utf8'));
      if (/className="sub"/.test(text)) found.push(path.relative(WEB_SRC, file));
    }
    assert.deepEqual(found, [], `пояснялки вернулись в:\n${found.join('\n')}`);
  });

  it('нет подсказок-пояснялок у панелей просмотра схем', () => {
    // «Колесо — масштаб, перетаскивание фона — сдвиг»: очевидно из поведения
    const found: string[] = [];
    for (const file of files) {
      const text = stripComments(fs.readFileSync(file, 'utf8'));
      if (/zoom-hint/.test(text) || /\bhint="/.test(text)) found.push(path.relative(WEB_SRC, file));
    }
    assert.deepEqual(found, [], `подсказки вернулись в:\n${found.join('\n')}`);
  });

  it('подписи под полями не дублируют placeholder', () => {
    // <input placeholder="не менее 8 символов" /> + <span class="hint">Не менее 8 символов</span>
    const found: string[] = [];
    for (const file of files) {
      const text = stripComments(fs.readFileSync(file, 'utf8'));
      const withHint = text.match(/className="hint"[^>]*>\s*([^<{]+?)\s*</g) ?? [];
      for (const h of withHint) found.push(`${path.relative(WEB_SRC, file)}: ${h.slice(0, 60)}`);
    }
    assert.deepEqual(found, [], `дублирующие подписи:\n${found.join('\n')}`);
  });
});
