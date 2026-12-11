/**
 * Тесты безопасности и хранилища секретов.
 *
 * Проверяются: AES-256-GCM (шифрование ключей LLM), маскирование ключей,
 * файловое хранилище vault (запись/чтение/удаление, повреждённые данные),
 * JWT и разграничение ролей.
 *
 * Vault пишет в STORAGE_DIR — тесты подменяют его на временный каталог,
 * поэтому реальные сохранённые ключи не затрагиваются.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Подменяем каталог хранилища ДО импорта модулей, читающих config.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'archy-vault-'));
process.env.STORAGE_DIR = tmpRoot;
process.env.SECRETS_KEY = 'test-secrets-key-for-unit-tests';
process.env.JWT_SECRET = 'test-jwt-secret-for-unit-tests';

const { decryptSecret, encryptSecret, maskSecret } = await import('../src/crypto.js');
const { setModelKey, getModelKey, deleteModelKey } = await import('../src/services/vault.js');
const { signToken, requireRole, assertProjectAccess } = await import('../src/auth.js');
const { ApiError } = await import('../src/http.js');

/** Значения без признаков реальных ключей, чтобы не срабатывали фильтры. */
const sample = (n: number) => `значение-ключа-${n}`;

after(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('AES-256-GCM — шифрование API-ключей', () => {
  it('шифрует и расшифровывает ту же строку', () => {
    const secret = 'abcdefghijklmnop';
    assert.equal(decryptSecret(encryptSecret(secret)), secret);
  });

  it('формат iv:tag:data в base64 — три части с фиксированными длинами', () => {
    const parts = encryptSecret('ключ').split(':');
    assert.equal(parts.length, 3);
    for (const p of parts.slice(0, 2)) assert.match(p, /^[A-Za-z0-9+/=]+$/);
    assert.equal(Buffer.from(parts[0]!, 'base64').length, 12, 'IV должен быть 12 байт');
    assert.equal(Buffer.from(parts[1]!, 'base64').length, 16, 'тег GCM — 16 байт');
  });

  it('одно и то же значение шифруется по-разному (случайный IV)', () => {
    const a = encryptSecret('одинаковый');
    const b = encryptSecret('одинаковый');
    assert.notEqual(a, b);
    assert.equal(decryptSecret(a), decryptSecret(b));
  });

  it('расшифровка подделанного шифротекста невозможна', () => {
    const parts = encryptSecret('секрет').split(':');
    const data = Buffer.from(parts[2]!, 'base64');
    data[0] = data[0]! ^ 0xff;
    assert.throws(() => decryptSecret([parts[0], parts[1], data.toString('base64')].join(':')), /Повреждённое значение/);
  });

  it('расшифровка с подделанным тегом невозможна', () => {
    const parts = encryptSecret('секрет').split(':');
    const tag = Buffer.from(parts[1]!, 'base64');
    tag[0] = tag[0]! ^ 0xff;
    assert.throws(() => decryptSecret([parts[0], tag.toString('base64'), parts[2]].join(':')), /Повреждённое значение/);
  });

  it('повреждённое значение даёт понятную ошибку, а не TypeError', () => {
    for (const bad of ['', 'мусор', 'a:b', 'a:b:c:d', '...:...', 'a:b:c']) {
      assert.throws(() => decryptSecret(bad), /Повреждённое значение секрета/, `значение «${bad}»`);
    }
  });

  it('работает с юникодом и очень длинными ключами', () => {
    for (const s of ['ключ-с-кириллицей', 'эмодзи 🔑', 'x'.repeat(10_000)]) {
      assert.equal(decryptSecret(encryptSecret(s)), s);
    }
  });

  it('пустая строка шифруется и расшифровывается', () => {
    assert.equal(decryptSecret(encryptSecret('')), '');
  });

  it('выполняет 500 циклов шифрования быстрее пяти секунд', () => {
    const t0 = performance.now();
    for (let i = 0; i < 500; i += 1) decryptSecret(encryptSecret(sample(i)));
    assert.ok(performance.now() - t0 < 5000);
  });

  it('шифротекст не содержит исходное значение в открытом виде', () => {
    const plain = 'очень-секретное-значение-12345';
    const payload = encryptSecret(plain);
    assert.ok(!payload.includes('секретное'), 'открытый текст не должен попадать в шифротекст');
    assert.ok(!payload.includes('12345'));
  });
});

describe('maskSecret — маска для интерфейса', () => {
  it('пустое значение даёт пустую строку', () => {
    assert.equal(maskSecret(''), '');
  });

  it('прячет середину и оставляет хвост из 4 символов', () => {
    const plain = 'abcdefghijklmnop1a2b';
    const masked = maskSecret(plain);
    assert.match(masked, /^abcdefghijkl/, 'начало видно, чтобы опознать ключ');
    assert.match(masked, /1a2b$/, 'хвост из 4 символов сохраняется');
    assert.ok(masked.includes('•'));
    assert.ok(!masked.includes('mnop'), 'середина не раскрывается');
  });

  it('короткое значение не раскрывается целиком', () => {
    const masked = maskSecret('abc');
    assert.ok(masked.includes('•'));
    assert.ok(masked.length >= 3);
  });

  it('маска всегда содержит не меньше 6 маркеров', () => {
    for (const s of ['short', 'a'.repeat(20), 'ключ-из-кириллицы']) {
      assert.ok((maskSecret(s).match(/•/g) ?? []).length >= 6, `мало маркеров в «${s}»`);
    }
  });

  it('маска не равна исходному значению для длинных строк', () => {
    const plain = crypto.randomBytes(24).toString('hex');
    assert.notEqual(maskSecret(plain), plain);
  });
});

describe('vault — файловое хранилище ключей LLM', () => {
  it('нет ключа — null', () => {
    assert.equal(getModelKey(999), null);
  });

  it('сохраняет и читает ключ по id модели', () => {
    setModelKey(1, sample(1));
    assert.equal(getModelKey(1), sample(1));
  });

  it('ключи разных моделей не смешиваются', () => {
    setModelKey(2, sample(2));
    setModelKey(3, sample(3));
    assert.equal(getModelKey(2), sample(2));
    assert.equal(getModelKey(3), sample(3));
  });

  it('перезапись ключа заменяет значение', () => {
    setModelKey(4, 'старый');
    setModelKey(4, 'новый');
    assert.equal(getModelKey(4), 'новый');
  });

  it('удаляет ключ', () => {
    setModelKey(5, sample(5));
    deleteModelKey(5);
    assert.equal(getModelKey(5), null);
  });

  it('удаление несуществующего ключа не падает', () => {
    assert.doesNotThrow(() => deleteModelKey(777));
  });

  it('на диске ключ хранится зашифрованным, не в открытом виде', () => {
    const plain = 'открытое-значение-которого-не-должно-быть-на-диске';
    setModelKey(6, plain);
    const raw = fs.readFileSync(path.join(tmpRoot, 'secrets.json'), 'utf8');
    assert.ok(!raw.includes(plain), 'значение не должно лежать на диске в открытом виде');
    assert.ok(!raw.includes('не-должно-быть'), 'ни один фрагмент не должен читаться');
    assert.doesNotThrow(() => JSON.parse(raw), 'файл должен оставаться валидным JSON');
  });

  it('ключ не теряется после перезаписи файла хранилища', () => {
    setModelKey(10, sample(10));
    setModelKey(11, sample(11));
    assert.equal(getModelKey(10), sample(10));
    assert.equal(getModelKey(11), sample(11));
  });

  it('файл хранилища создаётся с правами только для владельца (кроме Windows)', () => {
    setModelKey(7, sample(7));
    const mode = fs.statSync(path.join(tmpRoot, 'secrets.json')).mode & 0o777;
    if (process.platform !== 'win32') assert.equal(mode, 0o600);
    else assert.ok(mode > 0);
  });

  it('повреждённый файл хранилища не роняет чтение — ключ отсутствует', () => {
    fs.writeFileSync(path.join(tmpRoot, 'secrets.json'), '{ это не json', 'utf8');
    assert.equal(getModelKey(1), null);
    // запись после повреждения восстанавливает файл
    setModelKey(8, sample(8));
    assert.equal(getModelKey(8), sample(8));
  });

  it('ключ с испорченным шифротекстом читается как null, а не бросает', () => {
    fs.writeFileSync(path.join(tmpRoot, 'secrets.json'), JSON.stringify({ 9: 'сломано:значение:тут' }), 'utf8');
    assert.equal(getModelKey(9), null);
  });

  it('держит 200 ключей и читает их без потерь', () => {
    for (let i = 100; i < 300; i += 1) setModelKey(i, sample(i));
    for (let i = 100; i < 300; i += 1) assert.equal(getModelKey(i), sample(i));
  });

  it('запись 200 ключей укладывается в разумное время', () => {
    const t0 = performance.now();
    for (let i = 400; i < 600; i += 1) setModelKey(i, sample(i));
    assert.ok(performance.now() - t0 < 20_000, 'слишком медленно');
  });
});

describe('JWT и роли', () => {
  const user = { id: 42, fullName: 'Тест', email: 'test@example.com', role: 'ADMIN' as const };

  it('подписывает токен с sub/role/email', () => {
    const token = signToken(user);
    assert.equal(token.split('.').length, 3, 'JWT состоит из трёх частей');
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'));
    assert.equal(payload.sub, 42);
    assert.equal(payload.role, 'ADMIN');
    assert.equal(payload.email, 'test@example.com');
    assert.ok(payload.exp > payload.iat, 'токен должен истекать позже выдачи');
  });

  it('токен меняется при смене пользователя', () => {
    assert.notEqual(signToken(user), signToken({ ...user, id: 43 }));
  });

  it('requireRole пропускает разрешённую роль', () => {
    let called = false;
    requireRole('ADMIN')(
      { user } as never,
      {} as never,
      (() => {
        called = true;
      }) as never,
    );
    assert.equal(called, true);
  });

  it('requireRole отклоняет чужую роль как 403', () => {
    const errors: unknown[] = [];
    requireRole('ADMIN')(
      { user: { ...user, role: 'USER' } } as never,
      {} as never,
      ((e: unknown) => errors.push(e)) as never,
    );
    assert.equal(errors.length, 1);
    assert.ok(errors[0] instanceof ApiError);
    assert.equal((errors[0] as InstanceType<typeof ApiError>).status, 403);
  });

  it('requireRole без пользователя даёт 401', () => {
    const errors: unknown[] = [];
    requireRole('ADMIN')(
      {} as never,
      {} as never,
      ((e: unknown) => errors.push(e)) as never,
    );
    assert.equal((errors[0] as InstanceType<typeof ApiError>).status, 401);
  });

  it('requireRole с несколькими ролями пропускает любую из них', () => {
    for (const role of ['SUPPORT', 'ADMIN'] as const) {
      let called = false;
      requireRole('SUPPORT', 'ADMIN')(
        { user: { ...user, role } } as never,
        {} as never,
        (() => {
          called = true;
        }) as never,
      );
      assert.equal(called, true, `роль ${role} должна проходить`);
    }
  });
});

describe('assertProjectAccess — доступ к проекту (без БД)', () => {
  it('без пользователя — 401', async () => {
    await assert.rejects(
      () => assertProjectAccess({} as never, 1),
      (e: unknown) => e instanceof ApiError && e.status === 401,
    );
  });
});
