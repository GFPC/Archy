export interface DiagramUseCase {
  code: string;
  title: string;
  actor: string;
}

export interface ParsedDiagram {
  actors: string[];
  useCases: { title: string; actor: string }[];
  includes: { from: string; to: string }[];
}

const cleanName = (raw: string) => raw.replace(/^["'(]+|["')]+$/g, '').trim();

/** Строит диаграмму прецедентов PlantUML по таблице прецедентов (п. 1.4). */
export function buildUseCaseDiagram(projectName: string, useCases: DiagramUseCase[]): string {
  const actors = [...new Set(useCases.map((u) => u.actor.trim()).filter(Boolean))];
  const lines: string[] = ['@startuml', 'left to right direction', 'skinparam packageStyle rectangle'];

  actors.forEach((a, i) => lines.push(`actor "${a}" as A${i + 1}`));
  lines.push(`rectangle "${projectName.replace(/"/g, "'")}" {`);
  useCases.forEach((u, i) => {
    const label = `${u.code} ${u.title}`.replace(/"/g, "'");
    lines.push(`  usecase "${label}" as UC${i + 1}`);
  });
  useCases.forEach((u, i) => {
    const idx = actors.indexOf(u.actor.trim());
    if (idx >= 0) lines.push(`  A${idx + 1} --> UC${i + 1}`);
  });
  lines.push('}');
  lines.push('@enduml');
  return lines.join('\n');
}

/**
 * Разбор PlantUML: акторы, прецеденты и связи include.
 * Поддерживает `actor X`, `usecase "X" as U1`, `(X) as U1`, `A --> (X)`, `(A) .> (B) : <<include>>`.
 */
export function nextUseCaseCode(existing: string[]): string {
  const used = new Set(
    existing
      .map((c) => Number((c.match(/(\d+)/) ?? [])[1]))
      .filter((n) => Number.isFinite(n)),
  );
  let n = 1;
  while (used.has(n)) n += 1;
  return `UC-${String(n).padStart(2, '0')}`;
}

export function parseUseCaseDiagram(source: string): ParsedDiagram {
  const actors: string[] = [];
  const aliasActor = new Map<string, string>();
  const aliasUseCase = new Map<string, string>();
  const useCases: { title: string; actor: string }[] = [];
  const includes: { from: string; to: string }[] = [];

  const addActor = (name: string, alias?: string) => {
    const n = cleanName(name);
    if (!n) return;
    if (!actors.includes(n)) actors.push(n);
    if (alias) aliasActor.set(alias, n);
  };
  const addUseCase = (name: string, actor = '', alias?: string) => {
    const n = cleanName(name);
    if (!n) return;
    const existing = useCases.find((u) => u.title.toLowerCase() === n.toLowerCase());
    if (existing) {
      if (!existing.actor && actor) existing.actor = actor;
    } else {
      useCases.push({ title: n, actor });
    }
    if (alias) aliasUseCase.set(alias, n);
  };

  const lines = source
    .split(/\r?\n/)
    .map((l) => l.replace(/'.*$/, '').trim())
    .filter(Boolean);

  for (const line of lines) {
    if (/^@(start|end)uml/i.test(line)) continue;
    if (/^(left to right direction|top to bottom direction|skinparam|title|hide|show|scale|rectangle|package)\b/i.test(line)) {
      continue;
    }

    const actorDecl = line.match(/^actor\s+(?:"([^"]+)"|([\wА-Яа-яЁё .\-]+?))(?:\s+as\s+(\w+))?$/i);
    if (actorDecl) {
      addActor(actorDecl[1] ?? actorDecl[2] ?? '', actorDecl[3]);
      continue;
    }
    const actorShort = line.match(/^:([^:]+):(?:\s+as\s+(\w+))?$/);
    if (actorShort) {
      addActor(actorShort[1]!, actorShort[2]);
      continue;
    }
    const ucDecl = line.match(/^usecase\s+(?:"([^"]+)"|([\wА-Яа-яЁё .\-]+?))(?:\s+as\s+(\w+))?$/i);
    if (ucDecl) {
      // третий аргумент addUseCase — алиас, а не актор
      addUseCase(ucDecl[1] ?? ucDecl[2] ?? '', '', ucDecl[3]);
      continue;
    }
    const ucShort = line.match(/^\(([^)]+)\)(?:\s+as\s+(\w+))?$/);
    if (ucShort) {
      addUseCase(ucShort[1]!, '', ucShort[2]);
      continue;
    }

    // связи
    const rel = line.match(/^(.+?)\s*([-.<>|*o]{2,})\s*(.+?)(?:\s*:\s*(.+))?$/);
    if (!rel) continue;
    const left = cleanName(rel[1]!);
    const right = cleanName(rel[3]!);
    const label = (rel[4] ?? '').trim();

    const resolveActor = (token: string) => aliasActor.get(token) ?? (actors.includes(token) ? token : null);
    const resolveUseCase = (token: string) => aliasUseCase.get(token) ?? useCases.find((u) => u.title.toLowerCase() === token.toLowerCase())?.title ?? null;

    const leftActor = resolveActor(left);
    const rightActor = resolveActor(right);
    const leftUc = resolveUseCase(left);
    const rightUc = resolveUseCase(right);

    if (leftUc && rightUc) {
      if (/include|extend/i.test(label)) includes.push({ from: leftUc, to: rightUc });
      continue;
    }
    if (leftActor) {
      // прецедент ещё не объявлен — добавляем его с указанным актором
      if (rightUc) {
        const uc = useCases.find((u) => u.title === rightUc);
        if (uc && !uc.actor) uc.actor = leftActor;
      } else if (right && !rightActor) {
        addUseCase(right, leftActor);
        const uc = useCases.find((u) => u.title.toLowerCase() === cleanName(right).toLowerCase());
        if (uc && !uc.actor) uc.actor = leftActor;
      }
      continue;
    }
    if (rightActor) {
      if (leftUc) {
        const uc = useCases.find((u) => u.title === leftUc);
        if (uc && !uc.actor) uc.actor = rightActor;
      } else if (left) {
        addUseCase(left, rightActor);
        const uc = useCases.find((u) => u.title.toLowerCase() === cleanName(left).toLowerCase());
        if (uc && !uc.actor) uc.actor = rightActor;
      }
      continue;
    }
    // Неизвестные сущности: добавляем как прецеденты с актором по умолчанию
    if (!leftActor && !leftUc) addUseCase(left);
    if (!rightActor && !rightUc) addUseCase(right);
  }

  return {
    actors,
    useCases: useCases.map((u) => ({ ...u, actor: u.actor || actors[0] || 'Пользователь' })),
    includes,
  };
}
