// Сводка пакетного испытания: линковка, шум между повторами, обнаружение мутаций, побочные срабатывания.
import fs from 'node:fs';
const dir = process.argv[2] ?? '.';
const load = (tag, name) => { const f = `${dir}/rw_${tag}_${name}.json`; return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
const names = [...new Set(fs.readdirSync(dir).filter((f) => f.startsWith('rw_base1_') && f.endsWith('.json')).map((f) => f.slice(9, -5)))];
const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '—');
const T = { link: [0, 0], sym: [0, 0], matched: [0, 0], flips: [0, 0], stableLink: [0, 0], mutDet: [0, 0], delDet: [0, 0], delExact: [0, 0], ruleDet: [0, 0], coll: [0, 0], collBase: [0, 0], ai: 0, rej: 0, quotes: 0 };
const add = (k, hit, tot) => { T[k][0] += hit; T[k][1] += tot; };
const lines = [];
for (const n of names) {
  const b1 = load('base1', n), b2 = load('base2', n), mu = load('mut', n);
  if (!b1) continue;
  const rows = b1.rows;
  add('link', rows.filter((r) => r.fileOk).length, rows.length);
  add('sym', rows.filter((r) => r.symOk).length, rows.length);
  add('matched', rows.filter((r) => r.status === 'MATCHED').length, rows.length);
  let line = `${n.padEnd(40)} линк ${rows.filter((r) => r.fileOk).length}/${rows.length} | MATCHED ${rows.filter((r) => r.status === 'MATCHED').length}/${rows.length}`;
  if (b2) {
    const flips = rows.filter((r, i) => r.status !== b2.rows[i].status).length;
    const fo = (g) => (g ? g.split(':')[0].trim() : null);
    const linkDiff = rows.filter((r, i) => fo(r.got) !== fo(b2.rows[i].got)).length;
    add('flips', flips, rows.length); add('stableLink', rows.length - linkDiff, rows.length);
    line += ` | шум: статус сменился ${flips}, файл ссылки ${linkDiff}`;
  }
  if (mu) {
    const plan = JSON.parse(fs.readFileSync(`${dir}/rw_applied_${n}.json`, 'utf8')).filter((p) => p.applied);
    const mutOps = new Set(plan.map((p) => p.id));
    const kindOf = Object.fromEntries(plan.map((p) => [p.id, p.kind]));
    let det = 0, del = 0, delDet = 0, delExact = 0, rule = 0, ruleDet = 0;
    for (const r of mu.rows.filter((x) => mutOps.has(x.op))) {
      const hit = r.status !== 'MATCHED';
      if (kindOf[r.op] === 'delete') { del += 1; if (hit) delDet += 1; if (r.status === 'NOT_IMPLEMENTED') delExact += 1; }
      else { rule += 1; if (hit) ruleDet += 1; }
      det += hit ? 1 : 0;
    }
    add('mutDet', det, plan.length); add('delDet', delDet, del); add('delExact', delExact, del); add('ruleDet', ruleDet, rule);
    const untouched = b1.rows.filter((r) => !mutOps.has(r.op) && r.status === 'MATCHED');
    const broke = untouched.filter((r) => mu.rows.find((x) => x.op === r.op).status !== 'MATCHED').length;
    add('coll', broke, untouched.length);
    if (b2) { const k = untouched.filter((r) => b2.rows.find((x) => x.op === r.op).status !== 'MATCHED').length; add('collBase', k, untouched.length); }
    line += ` | мутаций ${plan.length}: найдено ${det} (удаление ${delDet}/${del}, точно «не реализовано» ${delExact}, правило ${ruleDet}/${rule}) | побочные ${broke}/${untouched.length}`;
  }
  const ai = b1.ai; if (ai) { T.ai += ai.answered; T.rej += ai.rejectedUnknownSymbol + ai.rejectedKindMismatch; }
  if (b1.semantic) T.quotes += b1.semantic.quotesRejected;
  lines.push(line);
}
console.log(lines.join('\n'));
const f = (k) => `${T[k][0]}/${T[k][1]} (${pct(...T[k])})`;
console.log(`\nИТОГО по ${names.length} репозиториям:\n  ссылка на нужный файл: ${f('link')}, на нужный символ: ${f('sym')}\n  прецедентов «соответствует» в исходных реализациях: ${f('matched')}\n  шум между двумя прогонами: статус сменился у ${f('flips')}, файл ссылки совпал ${f('stableLink')}\n  мутации: найдено ${f('mutDet')}; удаление обработчика ${f('delDet')}, из них точно «не реализовано» ${f('delExact')}; удаление правила ${f('ruleDet')}\n  побочные срабатывания на нетронутых прецедентах: ${f('coll')}; для сравнения шум без мутаций: ${f('collBase')}\n  ответов ИИ при линковке: ${T.ai}, отклонено кодом: ${T.rej}; отклонённых цитат: ${T.quotes}`);
