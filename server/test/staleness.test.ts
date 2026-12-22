import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyUseCaseChange,
  staleMarksForChange,
  staleMarksForMembership,
  type UseCaseState,
} from '../src/services/staleness.js';

const base: UseCaseState = {
  code: 'UC-01',
  title: 'Создание заявки',
  actor: 'Клиент',
  preconditions: 'Клиент вошёл в систему',
  mainScenario: '1) Открыть форму\n2) Отправить',
  postcondition: 'Заявка создана',
  altScenarios: [{ condition: 'Нет адреса', text: 'Показать ошибку' }],
  inputFields: ['Order.address'],
  outputFields: ['Order.id'],
};

const artifacts = (s: UseCaseState, t: UseCaseState) =>
  staleMarksForChange(classifyUseCaseChange(s, t), s, t).map((m) => m.artifact).sort();

describe('классификация правки прецедента', () => {
  it('без изменений ничего не устаревает', () => {
    const c = classifyUseCaseChange(base, { ...base });
    assert.deepEqual(c, { renamed: false, content: false });
    assert.deepEqual(staleMarksForChange(c, base, { ...base }), []);
  });

  it('пробелы по краям не считаются правкой', () => {
    const c = classifyUseCaseChange(base, { ...base, title: '  Создание заявки ', preconditions: 'Клиент вошёл в систему  ' });
    assert.deepEqual(c, { renamed: false, content: false });
  });

  it('смена названия: устаревают каркас, верификация и диаграмма; содержание не тронуто', () => {
    const next = { ...base, title: 'Оформление заявки' };
    assert.deepEqual(classifyUseCaseChange(base, next), { renamed: true, content: false });
    assert.deepEqual(artifacts(base, next), ['EXPORT_DIAGRAM', 'SCAFFOLD', 'VERIFICATION']);
  });

  it('смена кода называет старый и новый код в причине', () => {
    const next = { ...base, code: 'UC-10' };
    const marks = staleMarksForChange(classifyUseCaseChange(base, next), base, next);
    assert.match(marks[0]?.reason ?? '', /UC-01.*UC-10/);
  });

  it('смена содержания: диаграмма в экспорте не устаревает', () => {
    const next = { ...base, postcondition: 'Заявка создана и отправлена' };
    assert.deepEqual(classifyUseCaseChange(base, next), { renamed: false, content: true });
    assert.deepEqual(artifacts(base, next), ['SCAFFOLD', 'VERIFICATION']);
  });

  it('смена данных и альтернативных сценариев — это содержание', () => {
    assert.equal(classifyUseCaseChange(base, { ...base, inputFields: [...base.inputFields, 'Order.phone'] }).content, true);
    assert.equal(
      classifyUseCaseChange(base, { ...base, altScenarios: [{ condition: 'Нет телефона', text: 'Запросить' }] }).content,
      true,
    );
  });

  it('смена названия вместе с содержанием: оба признака', () => {
    const next = { ...base, title: 'Другое', actor: 'Диспетчер' };
    assert.deepEqual(classifyUseCaseChange(base, next), { renamed: true, content: true });
  });
});

describe('добавление и удаление прецедента', () => {
  it('затрагивает все три артефакта и называет код', () => {
    const added = staleMarksForMembership('added', 'UC-07');
    assert.equal(added.length, 3);
    assert.ok(added.every((m) => m.reason === 'Добавлен прецедент UC-07'));
    assert.ok(staleMarksForMembership('removed', 'UC-07').every((m) => /Удалён прецедент UC-07/.test(m.reason)));
  });
});
