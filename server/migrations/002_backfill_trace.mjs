// Перенос существующих данных: JSON-поля сущностей, «Entity.field» и use_case_ids -> типизированные связи.
export default async function (conn) {
  const parse = (v, fb) => {
    if (v == null) return fb;
    try {
      const x = typeof v === 'string' ? JSON.parse(v) : v;
      return Array.isArray(x) ? x : fb;
    } catch {
      return fb;
    }
  };

  const [entities] = await conn.query('SELECT id, project_id, name, fields FROM data_entities');
  const fieldId = new Map(); // `${project}|${entity}.${field}` -> id
  for (const e of entities) {
    let pos = 0;
    const seen = new Set();
    for (const f of parse(e.fields, [])) {
      const name = String(f?.name ?? '').trim().slice(0, 100);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const [r] = await conn.query(
        'INSERT INTO entity_fields (entity_id, name, type, required, constraints_text, position) VALUES (?, ?, ?, ?, ?, ?)',
        [e.id, name, String(f.type ?? 'string').slice(0, 100), f.required === false ? 0 : 1, String(f.constraints ?? '').slice(0, 255), pos++],
      );
      fieldId.set(`${e.project_id}|${e.name}.${name}`, r.insertId);
    }
  }

  const [ucs] = await conn.query('SELECT id, project_id, main_scenario, input_fields, output_fields FROM use_cases');
  for (const uc of ucs) {
    let pos = 0;
    for (const raw of String(uc.main_scenario ?? '').split(/\r?\n/)) {
      const text = raw.replace(/^\s*\d+\s*[).:]\s*/, '').trim();
      if (text) {
        await conn.query('INSERT INTO use_case_steps (use_case_id, position, text) VALUES (?, ?, ?)', [uc.id, ++pos, text.slice(0, 2000)]);
      }
    }
    for (const [dir, list] of [['IN', parse(uc.input_fields, [])], ['OUT', parse(uc.output_fields, [])]]) {
      for (const ref of new Set(list.filter((x) => typeof x === 'string'))) {
        const id = fieldId.get(`${uc.project_id}|${ref}`);
        if (id) {
          await conn.query('INSERT IGNORE INTO use_case_fields (use_case_id, field_id, direction) VALUES (?, ?, ?)', [uc.id, id, dir]);
        } else {
          await conn.query('INSERT IGNORE INTO use_case_unresolved_refs (use_case_id, direction, ref_text) VALUES (?, ?, ?)', [uc.id, dir, ref.slice(0, 255)]);
        }
      }
    }
  }

  const [wins] = await conn.query('SELECT id, project_id, use_case_ids FROM ui_windows');
  const [ucIds] = await conn.query('SELECT id, project_id FROM use_cases');
  const ucProject = new Map(ucIds.map((u) => [Number(u.id), Number(u.project_id)]));
  for (const w of wins) {
    for (const raw of new Set(parse(w.use_case_ids, []).map(Number))) {
      if (ucProject.get(raw) === Number(w.project_id)) {
        await conn.query('INSERT IGNORE INTO use_case_windows (use_case_id, window_id) VALUES (?, ?)', [raw, w.id]);
      }
    }
  }
}
