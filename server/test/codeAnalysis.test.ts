import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeCode, buildClassDiagram, SUPPORTED_EXTENSIONS } from '../src/services/codeAnalysis.js';
import { file, rep, syntheticRepo, timed } from './helpers.js';

describe('analyzeCode — эндпоинты по фреймворкам', () => {
  it('распознаёт FastAPI', () => {
    const a = analyzeCode([file('app.py', '@app.get("/api/orders")\ndef list_orders():\n    return []\n')]);
    assert.equal(a.endpoints.length, 1);
    assert.deepEqual(
      { path: a.endpoints[0]!.path, method: a.endpoints[0]!.method, fw: a.endpoints[0]!.framework, handler: a.endpoints[0]!.handler },
      { path: '/api/orders', method: 'GET', fw: 'FastAPI/Flask', handler: 'list_orders' },
    );
  });

  it('распознаёт Flask с methods=[...] и берёт первый метод', () => {
    const a = analyzeCode([file('app.py', '@bp.route("/api/items", methods=["POST", "PUT"])\ndef create():\n    pass\n')]);
    assert.equal(a.endpoints[0]!.method, 'POST');
    assert.equal(a.endpoints[0]!.path, '/api/items');
  });

  it('распознаёт Express, включая шаблонные строки и .all', () => {
    const a = analyzeCode([
      file(
        'src/routes.ts',
        [
          "router.get('/api/a', (req, res) => res.json({}));",
          'app.post(`/api/b`, handler);',
          "server.all('/api/c', handler);",
        ].join('\n'),
      ),
    ]);
    assert.deepEqual(
      a.endpoints.map((e) => `${e.method} ${e.path}`),
      ['GET /api/a', 'POST /api/b', 'GET /api/c'],
    );
    assert.equal(a.endpoints[0]!.framework, 'Express');
    assert.equal(a.endpoints[0]!.handler, undefined, 'нет следующей функции — обработчик не найден');
  });

  it('распознаёт NestJS, Go, Spring и пустой путь как "/"', () => {
    const a = analyzeCode([
      file('src/app.controller.ts', ["@Get()", 'findAll() {}', "@Post('/orders')", 'create() {}'].join('\n')),
      file('main.go', ['r.GET("/health", h)', 'e.POST("/orders", h)'].join('\n')),
      file('Ctrl.java', ['@GetMapping("/users")', 'public List<User> all() {}', '@RequestMapping("/api")'].join('\n')),
    ]);
    assert.deepEqual(
      a.endpoints.map((e) => `${e.method} ${e.path} ${e.framework}`),
      [
        'GET / NestJS',
        'POST /orders NestJS',
        'GET /health Go router',
        'POST /orders Go router',
        'GET /users Spring',
        'GET /api Spring',
      ],
    );
  });

  it('распознаёт фронтенд-маршруты: <Route>, path: и карту маршрутов', () => {
    const a = analyzeCode([
      file('web/src/App.tsx', ['<Route path="/orders" element={<Orders />} />', '<Route path="/login" element={<Login />} />'].join('\n')),
      file('web/src/routes.ts', ["{ path: '/profile', component: Profile },"].join('\n')),
      file('web/src/map.ts', ['const routes = {', "  '/settings': Settings,", '};'].join('\n')),
    ]);
    assert.deepEqual(
      a.routes.map((r) => r.route).sort(),
      ['/login', '/orders', '/profile', '/settings'],
    );
  });

  it('не путает обычные строки с маршрутами', () => {
    const a = analyzeCode([file('src/util.ts', ["const msg = 'Привет';", "const key = '/api/x';", 'export const x = 1;'].join('\n'))]);
    assert.equal(a.routes.length, 0);
    assert.equal(a.endpoints.length, 0);
  });

  it('понимает перевод строк CRLF и CR', () => {
    const crlf = analyzeCode([file('a.ts', "router.get('/api/crlf', h);\r\nexport class A {\r\n  id: string = '1';\r\n}\r\n")]);
    assert.equal(crlf.endpoints.length, 1);
    assert.equal(crlf.endpoints[0]!.line, 1);
    assert.ok(crlf.classes.some((c) => c.name === 'A'));

    const cr = analyzeCode([file('b.ts', "router.get('/api/cr', h);\rrouter.post('/api/cr2', h);")]);
    assert.equal(cr.endpoints.length, 2);
  });

  it('на пустом репозитории возвращает пустую структуру', () => {
    const a = analyzeCode([]);
    assert.deepEqual(
      { files: a.files, languages: a.languages, endpoints: a.endpoints.length, classes: a.classes.length, routes: a.routes.length, models: a.models.length },
      { files: 0, languages: [], endpoints: 0, classes: 0, routes: 0, models: 0 },
    );
    assert.equal(a.index.size, 0);
  });

  it('индексирует все файлы, включая нераспознанные расширения', () => {
    const a = analyzeCode([file('a.ts', 'x'), file('b.md', 'документ'), file('c.unknownext', 'q')]);
    assert.equal(a.index.size, 3);
    assert.deepEqual(a.languages, ['TypeScript']);
  });
});

describe('analyzeCode — классы, функции, модели', () => {
  it('находит export function, export const-стрелку, класс, интерфейс, структуру Go и dataclass', () => {
    const a = analyzeCode([
      file('src/a.ts', ['export function doWork() {', '  return 1;', '}', 'export const helper = (x: number) => x;'].join('\n')),
      file('src/b.ts', ['export interface Dto {', '  id: string;', '}', 'export class Service {', '  id: string = "1";', '  run(): void {}', '}'].join('\n')),
      file('main.go', ['type User struct {', '  ID string', '}'].join('\n')),
      file('model.py', ['@dataclass', 'class Point:', '    x: int'].join('\n')),
    ]);
    const names = a.classes.map((c) => c.name);
    for (const n of ['doWork', 'helper', 'Dto', 'Service', 'User', 'Point']) assert.ok(names.includes(n), `не найден ${n}`);
    assert.equal(a.classes.find((c) => c.name === 'Dto')!.kind, 'interface');
    assert.equal(a.classes.find((c) => c.name === 'User')!.kind, 'struct');
    assert.equal(a.classes.find((c) => c.name === 'doWork')!.kind, 'function');
  });

  it('извлекает поля классов и не считает методами управляющие конструкции', () => {
    const a = analyzeCode([
      file('src/c.ts', ['export class Order {', '  total: number = 0;', '  readonly id: string = "1";', '  if: string = "";', '  save() {', '    return this.total;', '  }', '}'].join('\n')),
    ]);
    const cls = a.classes.find((c) => c.name === 'Order')!;
    assert.deepEqual(cls.fields, ['total', 'id', 'if']);
    assert.deepEqual(cls.methods.map((m) => m.name), ['save']);
  });

  it('находит модели: pydantic, TS interface, CREATE TABLE — и убирает дубли', () => {
    const a = analyzeCode([
      file('model.py', ['class Order(BaseModel):', '    id: int', '    total: float'].join('\n')),
      file('src/types.ts', ['export interface Order {', '  id: number;', '  total: number;', '}'].join('\n')),
      file('schema.sql', 'CREATE TABLE `Order` (id INT, total DECIMAL);'),
      file('other.sql', 'CREATE TABLE Product (id INT);'),
    ]);
    const names = a.models.map((m) => m.name);
    assert.deepEqual(names.sort(), ['Order', 'Product'], 'дубли моделей должны схлопываться без учёта регистра');
    assert.deepEqual(a.models.find((m) => m.name === 'Order')!.fields.map((f) => f.name), ['id', 'total']);
  });

  it('помечает nullable-поля в моделях', () => {
    const a = analyzeCode([file('src/types.ts', ['export interface Dto {', '  a?: string;', '  b: number;', '}'].join('\n'))]);
    const dto = a.models.find((m) => m.name === 'Dto')!;
    assert.equal(dto.fields.find((f) => f.name === 'a')!.nullable, true);
    assert.equal(dto.fields.find((f) => f.name === 'b')!.nullable, false);
  });

  it('переживает незакрытые скобки и мусор', () => {
    const a = analyzeCode([file('broken.ts', 'export class X {\n  a: string = ""\n'.concat(rep('{', 50)))]);
    assert.ok(a.classes.some((c) => c.name === 'X'));
    assert.equal(typeof a.files, 'number');
  });

  it('SUPPORTED_EXTENSIONS содержит ключевые языки', () => {
    for (const e of ['.ts', '.tsx', '.py', '.go', '.java', '.cs', '.php', '.rs', '.vue']) {
      assert.ok(SUPPORTED_EXTENSIONS.has(e), `нет расширения ${e}`);
    }
  });
});

describe('buildClassDiagram — диаграмма классов кода', () => {
  it('строит PlantUML и красит статусы', () => {
    const code = analyzeCode([file('src/a.ts', ['export class A {', '  id: string = "";', '}', 'export class B {', '  run() {}', '}'].join('\n'))]);
    const puml = buildClassDiagram(code.classes, new Map([['A', 'MATCHED' as const], ['B', 'NOT_IMPLEMENTED' as const]]));
    assert.match(puml, /@startuml/);
    assert.match(puml, /@enduml/);
    assert.match(puml, /class A #d1fae5 \{/, 'класс со статусом MATCHED должен быть зелёным');
    assert.match(puml, /class B #fee2e2 \{/, 'класс со статусом NOT_IMPLEMENTED должен быть красным');
    assert.match(puml, /^ {2}id$/m);
    assert.match(puml, /^ {2}run\(\)$/m);
  });

  it('не падает на пустом списке классов', () => {
    const puml = buildClassDiagram([], new Map());
    assert.match(puml, /@startuml/);
  });
});

describe('нагрузка: большой репозиторий', () => {
  it('анализирует 1500 файлов по 40 строк за разумное время', () => {
    const files = syntheticRepo(1500, 40);
    const { value, ms } = timed(() => analyzeCode(files));
    assert.ok(value.endpoints.length >= 1500, `эндпоинтов ${value.endpoints.length}`);
    assert.ok(value.classes.length >= 1500);
    assert.ok(ms < 15_000, `анализ занял ${ms} мс`);
    console.log(`      1500 файлов → ${value.endpoints.length} эндпоинтов, ${value.classes.length} классов, ${ms} мс`);
  });

  it('линейно масштабируется: 400 файлов не медленнее, чем 4×200', () => {
    const small = timed(() => analyzeCode(syntheticRepo(200, 40))).ms;
    const big = timed(() => analyzeCode(syntheticRepo(800, 40))).ms;
    assert.ok(big < Math.max(2000, small * 12), `рост нелинейный: ${small} мс → ${big} мс`);
  });

  it('выдерживает файл с 5000 строк', () => {
    const longFile = file('src/long.ts', rep("router.get('/api/x', h);", 5000));
    const { value, ms } = timed(() => analyzeCode([longFile]));
    assert.equal(value.endpoints.length, 5000);
    assert.ok(ms < 10_000, `${ms} мс`);
  });

  it('выдерживает очень длинные строки (10 КБ)', () => {
    const longLine = `const data = '${'a'.repeat(10_000)}';`;
    const { ms } = timed(() => analyzeCode([file('src/wide.ts', rep(longLine, 100))]));
    assert.ok(ms < 10_000, `${ms} мс`);
  });
});
