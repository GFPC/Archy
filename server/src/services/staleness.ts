import { query, run } from '../db.js';

export type Artifact = 'SCAFFOLD' | 'VERIFICATION' | 'EXPORT_DIAGRAM';

export interface StaleMark {
  artifact: Artifact;
  reason: string;
}

/** Часть прецедента, которая влияет на производные артефакты. */
export interface UseCaseState {
  code: string;
  title: string;
  actor: string;
  preconditions: string;
  mainScenario: string;
  postcondition: string;
  altScenarios: unknown[];
  inputFields: string[];
  outputFields: string[];
}

export interface UseCaseChange {
  /** изменился код или название */
  renamed: boolean;
  /** изменилось содержание: актор, условия, сценарии, данные */
  content: boolean;
}

const CONTENT_KEYS: (keyof UseCaseState)[] = [
  'actor',
  'preconditions',
  'mainScenario',
  'postcondition',
  'altScenarios',
  'inputFields',
  'outputFields',
];

const norm = (v: unknown) => JSON.stringify(typeof v === 'string' ? v.trim() : (v ?? ''));

/** Что именно изменилось в прецеденте: имя или содержание. */
export function classifyUseCaseChange(before: UseCaseState, after: UseCaseState): UseCaseChange {
  return {
    renamed: before.code.trim() !== after.code.trim() || before.title.trim() !== after.title.trim(),
    content: CONTENT_KEYS.some((k) => norm(before[k]) !== norm(after[k])),
  };
}

/**
 * Какие артефакты устаревают после правки прецедента.
 * Каркас и верификация зависят и от имени, и от содержания. Диаграмма в экспорте — только от имени.
 */
export function staleMarksForChange(change: UseCaseChange, before: UseCaseState, after: UseCaseState): StaleMark[] {
  if (!change.renamed && !change.content) return [];
  const label = `${after.code} ${after.title}`.trim();
  const what = change.renamed
    ? before.code.trim() !== after.code.trim()
      ? `изменён код прецедента ${before.code} на ${after.code}`
      : `изменено название прецедента ${after.code}`
    : `изменено содержание прецедента ${label}`;
  const marks: StaleMark[] = [
    { artifact: 'SCAFFOLD', reason: capitalize(what) },
    { artifact: 'VERIFICATION', reason: capitalize(what) },
  ];
  if (change.renamed) marks.push({ artifact: 'EXPORT_DIAGRAM', reason: capitalize(what) });
  return marks;
}

/** Устаревание при добавлении или удалении прецедента: затронуты все три артефакта. */
export function staleMarksForMembership(kind: 'added' | 'removed', code: string): StaleMark[] {
  const text = kind === 'added' ? `Добавлен прецедент ${code}` : `Удалён прецедент ${code}`;
  return (['SCAFFOLD', 'VERIFICATION', 'EXPORT_DIAGRAM'] as Artifact[]).map((artifact) => ({ artifact, reason: text }));
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Ставит пометки. Если артефакт уже устарел, причина остаётся первой, дата не сдвигается. */
export async function markStale(projectId: number, marks: StaleMark[]): Promise<void> {
  for (const m of marks) {
    await run(
      `INSERT INTO project_stale (project_id, artifact, reason) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE reason = reason`,
      [projectId, m.artifact, m.reason.slice(0, 500)],
    );
  }
}

export async function clearStale(projectId: number, artifact: Artifact): Promise<void> {
  await run('DELETE FROM project_stale WHERE project_id = ? AND artifact = ?', [projectId, artifact]);
}

export interface StaleInfo {
  reason: string;
  since: Date;
}

export interface ProjectStale {
  scaffold: StaleInfo | null;
  verification: StaleInfo | null;
  exportDiagram: StaleInfo | null;
}

/** Пометки проекта. Показываются только для артефактов, которые уже построены. */
export async function getStale(
  projectId: number,
  built: { scaffold: boolean; verification: boolean; exportDiagram: boolean },
): Promise<ProjectStale> {
  const rows = await query<{ artifact: Artifact; reason: string; stale_since: Date }>(
    'SELECT artifact, reason, stale_since FROM project_stale WHERE project_id = ?',
    [projectId],
  );
  const pick = (a: Artifact, exists: boolean): StaleInfo | null => {
    const r = rows.find((x) => x.artifact === a);
    return r && exists ? { reason: r.reason, since: r.stale_since } : null;
  };
  return {
    scaffold: pick('SCAFFOLD', built.scaffold),
    verification: pick('VERIFICATION', built.verification),
    exportDiagram: pick('EXPORT_DIAGRAM', built.exportDiagram),
  };
}
