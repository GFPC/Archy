import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildUseCaseDiagram, nextUseCaseCode, parseUseCaseDiagram } from '../src/services/plantuml.js';

describe('buildUseCaseDiagram — генерация диаграммы прецедентов', () => {
  it('строит диаграмму с акторами и прецедентами', () => {
    const puml = buildUseCaseDiagram('Система заказов', [
      { code: 'UC-01', title: 'Оформить заказ', actor: 'Менеджер' },
      { code: 'UC-02', title: 'Отменить заказ', actor: 'Менеджер' },
      { code: 'UC-03', title: 'Просмотреть отчёт', actor: 'Администратор' },
    ]);
    assert.match(puml, /@startuml/);
    assert.match(puml, /@enduml/);
    assert.match(puml, /actor "Менеджер"/);
    assert.match(puml, /actor "Администратор"/);
    assert.match(puml, /usecase "UC-01 Оформить заказ" as UC\d+/);
    assert.match(puml, /usecase "UC-03 Просмотреть отчёт" as UC\d+/);
    assert.match(puml, /A\d+ --> UC\d+/, 'актор должен быть связан с прецедентом через алиасы');
  });

  it('не дублирует акторов при повторении', () => {
    const puml = buildUseCaseDiagram('P', [
      { code: 'UC-01', title: 'A', actor: 'Менеджер' },
      { code: 'UC-02', title: 'B', actor: 'Менеджер' },
    ]);
    assert.equal((puml.match(/actor "Менеджер"/g) ?? []).length, 1);
  });

  it('пустой список прецедентов даёт валидную пустую диаграмму', () => {
    const puml = buildUseCaseDiagram('Пусто', []);
    assert.match(puml, /@startuml/);
    assert.match(puml, /@enduml/);
    assert.doesNotMatch(puml, /usecase/);
  });

  it('экранирует кавычки и переводы строк в названиях', () => {
    const puml = buildUseCaseDiagram('P', [{ code: 'UC-01', title: 'Сказать "привет"', actor: 'Клиент' }]);
    assert.equal((puml.match(/"/g) ?? []).length % 2, 0, 'кавычки должны быть сбалансированы');
    assert.doesNotMatch(puml, /\n.*Сказать\n/, 'перевод строки не должен ломать строку диаграммы');
  });

  it('строит диаграмму на 1000 прецедентов за разумное время', () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({
      code: `UC-${String(i + 1).padStart(3, '0')}`,
      title: `Прецедент номер ${i + 1}`,
      actor: `Актор ${i % 20}`,
    }));
    const t0 = performance.now();
    const puml = buildUseCaseDiagram('Большой проект', many);
    const ms = Math.round(performance.now() - t0);
    assert.equal((puml.match(/^ {2}usecase /gm) ?? []).length, 1000);
    assert.equal((puml.match(/^actor /gm) ?? []).length, 20);
    assert.ok(ms < 5000, `${ms} мс`);
    assert.ok(puml.length > 30_000);
  });
});

describe('nextUseCaseCode — свободный код прецедента', () => {
  it('первый код — UC-01', () => assert.equal(nextUseCaseCode([]), 'UC-01'));

  it('пропускает занятые номера и берёт минимальный свободный', () => {
    assert.equal(nextUseCaseCode(['UC-01', 'UC-02']), 'UC-03');
    assert.equal(nextUseCaseCode(['UC-01', 'UC-03']), 'UC-02');
    assert.equal(nextUseCaseCode(['UC-02']), 'UC-01');
  });

  it('игнорирует мусор и строки без цифр', () => {
    assert.equal(nextUseCaseCode(['мусор', 'UC-', 'UC-01']), 'UC-02');
  });

  it('переходит на трёхзначные номера', () => {
    const used = Array.from({ length: 99 }, (_, i) => `UC-${String(i + 1).padStart(2, '0')}`);
    assert.equal(nextUseCaseCode(used), 'UC-100');
  });

  it('выдерживает 5000 существующих кодов', () => {
    const used = Array.from({ length: 5000 }, (_, i) => `UC-${i + 1}`);
    const t0 = performance.now();
    assert.equal(nextUseCaseCode(used), 'UC-5001');
    assert.ok(performance.now() - t0 < 1000);
  });
});

describe('parseUseCaseDiagram — импорт PlantUML', () => {
  it('читает акторов и прецеденты в кавычках', () => {
    const d = parseUseCaseDiagram(
      ['@startuml', 'actor "Менеджер" as M', 'usecase "Оформить заказ" as UC1', 'M --> UC1', '@enduml'].join('\n'),
    );
    assert.deepEqual(d.actors, ['Менеджер']);
    assert.equal(d.useCases.length, 1);
    assert.equal(d.useCases[0]!.title, 'Оформить заказ');
    assert.equal(d.useCases[0]!.actor, 'Менеджер');
  });

  it('читает краткий синтаксис :актор: и (прецедент)', () => {
    const d = parseUseCaseDiagram(['@startuml', ':Клиент:', '(Оформить заказ)', ':Клиент: --> (Оформить заказ)', '@enduml'].join('\n'));
    assert.deepEqual(d.actors, ['Клиент']);
    assert.equal(d.useCases[0]!.actor, 'Клиент');
  });

  it('без объявлений прецедент берётся из связи с актором', () => {
    const d = parseUseCaseDiagram(['@startuml', 'actor "Клиент"', '"Клиент" --> "Оформить заказ"', '@enduml'].join('\n'));
    assert.equal(d.useCases.length, 1);
    assert.equal(d.useCases[0]!.title, 'Оформить заказ');
    assert.equal(d.useCases[0]!.actor, 'Клиент');
  });

  it('распознаёт include/extend как связи прецедентов', () => {
    const d = parseUseCaseDiagram(
      [
        '@startuml',
        'usecase "Оформить заказ" as A',
        'usecase "Проверить остаток" as B',
        'A ..> B : include',
        '@enduml',
      ].join('\n'),
    );
    assert.equal(d.includes.length, 1);
    assert.deepEqual(d.includes[0], { from: 'Оформить заказ', to: 'Проверить остаток' });
  });

  it('не дублирует прецеденты и дополняет актора', () => {
    const d = parseUseCaseDiagram(
      [
        '@startuml',
        'usecase "Оформить заказ"',
        'actor "Менеджер"',
        '"Менеджер" --> "Оформить заказ"',
        'usecase "Оформить заказ"',
        '@enduml',
      ].join('\n'),
    );
    assert.equal(d.useCases.length, 1);
    assert.equal(d.useCases[0]!.actor, 'Менеджер');
  });

  it('игнорирует комментарии, skinparam, title и пустые строки', () => {
    const d = parseUseCaseDiagram(
      [
        '@startuml',
        "' это комментарий с usecase",
        'skinparam backgroundColor white',
        'title Моя диаграмма',
        'left to right direction',
        'package "Модуль" {',
        '',
        'usecase "Реальный"',
        '@enduml',
      ].join('\n'),
    );
    assert.deepEqual(
      d.useCases.map((u) => u.title),
      ['Реальный'],
    );
  });

  it('на мусоре и пустой строке возвращает пустую структуру', () => {
    for (const src of ['', 'не plantuml вообще', '@startuml\n@enduml']) {
      const d = parseUseCaseDiagram(src);
      assert.deepEqual(d.actors, []);
      assert.deepEqual(d.useCases, []);
      assert.deepEqual(d.includes, []);
    }
  });

  it('понимает CRLF', () => {
    const d = parseUseCaseDiagram('@startuml\r\nusecase "А"\r\n@enduml');
    assert.deepEqual(
      d.useCases.map((u) => u.title),
      ['А'],
    );
  });

  it('разбирает диаграмму на 800 прецедентов за разумное время', () => {
    const lines = ['@startuml'];
    for (let i = 0; i < 800; i += 1) {
      lines.push(`actor "Актор ${i % 10}" as A${i % 10}`);
      lines.push(`usecase "Прецедент ${i}" as U${i}`);
      lines.push(`A${i % 10} --> U${i}`);
    }
    lines.push('@enduml');
    const t0 = performance.now();
    const d = parseUseCaseDiagram(lines.join('\n'));
    const ms = Math.round(performance.now() - t0);
    assert.equal(d.useCases.length, 800);
    assert.equal(d.actors.length, 10);
    assert.ok(ms < 5000, `${ms} мс`);
  });

  it('round-trip: построенная диаграмма читается обратно', () => {
    const src = [
      { code: 'UC-01', title: 'Оформить заказ', actor: 'Менеджер' },
      { code: 'UC-02', title: 'Отменить заказ', actor: 'Менеджер' },
      { code: 'UC-03', title: 'Просмотреть отчёт', actor: 'Администратор' },
    ];
    const d = parseUseCaseDiagram(buildUseCaseDiagram('P', src));
    assert.deepEqual(d.actors.sort(), ['Администратор', 'Менеджер']);
    assert.deepEqual(
      d.useCases.map((u) => u.title).sort(),
      ['UC-01 Оформить заказ', 'UC-02 Отменить заказ', 'UC-03 Просмотреть отчёт'],
    );
    for (const uc of d.useCases) assert.ok(uc.actor, `у ${uc.title} должен быть актор`);
  });
});
