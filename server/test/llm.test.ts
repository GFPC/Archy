import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractJson } from '../src/services/llm.js';

describe('extractJson — разбор ответов LLM', () => {
  it('читает чистый JSON', () => {
    assert.deepEqual(extractJson<{ a: number }>('{"a":1}'), { a: 1 });
  });

  it('читает JSON в ```-блоке', () => {
    assert.deepEqual(extractJson('```json\n{"a":2}\n```'), { a: 2 });
  });

  it('игнорирует текст до объекта', () => {
    assert.deepEqual(extractJson('Вот результат: {"a":3}'), { a: 3 });
  });

  it('читает массив', () => {
    assert.deepEqual(extractJson('[1,2,3]'), [1, 2, 3]);
  });

  it('обрезает мусор после закрывающей скобки', () => {
    assert.deepEqual(extractJson('{"a":4} надеюсь, помог'), { a: 4 });
  });

  it('возвращает null, если JSON нет', () => {
    assert.equal(extractJson('никакого json тут нет'), null);
  });

  it('возвращает null на битом JSON', () => {
    assert.equal(extractJson('{"a": }'), null);
  });

  it('не падает на пустой строке', () => {
    assert.equal(extractJson(''), null);
  });

  it('сохраняет вложенные структуры', () => {
    const parsed = extractJson<{ list: { id: number }[] }>('{"list":[{"id":1},{"id":2}]}');
    assert.equal(parsed?.list.length, 2);
  });
});
