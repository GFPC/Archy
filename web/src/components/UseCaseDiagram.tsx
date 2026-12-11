import { useMemo } from 'react';
import type { UseCase } from '../types';
import ZoomPane from './ZoomPane';

interface Props {
  useCases: UseCase[];
  projectName: string;
}

/**
 * Диаграмма прецедентов, построенная по таблице прецедентов (п. 1.4).
 * Акторы слева, прецеденты в рамке системы, связи «актор — прецедент».
 */
export default function UseCaseDiagram({ useCases, projectName }: Props) {
  const layout = useMemo(() => {
    const actors: string[] = [];
    for (const uc of useCases) if (uc.actor && !actors.includes(uc.actor)) actors.push(uc.actor);

    const rowHeight = 46;
    const actorGap = 30;
    const actorCount = Math.max(1, actors.length);
    const ucCount = Math.max(1, useCases.length);
    const contentHeight = Math.max(actorCount * (rowHeight + actorGap), ucCount * rowHeight) + 80;
    const height = Math.max(260, contentHeight);

    const actorPos = new Map<string, { x: number; y: number }>();
    const totalActorsHeight = actorCount * (rowHeight + actorGap);
    const actorStart = (height - totalActorsHeight) / 2 + rowHeight / 2;
    actors.forEach((a, i) => actorPos.set(a, { x: 90, y: actorStart + i * (rowHeight + actorGap) }));

    const ucPos = new Map<number, { x: number; y: number }>();
    const totalUcHeight = ucCount * rowHeight;
    const ucStart = (height - totalUcHeight) / 2 + rowHeight / 2;
    useCases.forEach((uc, i) => ucPos.set(uc.id, { x: 430, y: ucStart + i * rowHeight }));

    const width = 820;
    const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
    for (const uc of useCases) {
      const a = actorPos.get(uc.actor);
      const u = ucPos.get(uc.id);
      if (a && u) lines.push({ x1: a.x + 34, y1: a.y, x2: u.x - 118, y2: u.y });
    }

    return { actors, actorPos, ucPos, lines, width, height };
  }, [useCases]);

  if (useCases.length === 0) {
    return <div className="muted small">В таблице прецедентов пока нет строк — диаграмма появится после добавления.</div>;
  }

  return (
    <ZoomPane
      contentWidth={layout.width}
      contentHeight={layout.height}
      viewportHeight="clamp(360px, 54vh, 560px)"
      hint="Колесо — масштаб, перетаскивание фона — сдвиг"
    >
      <svg
        width={layout.width}
        height={layout.height}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        style={{ display: 'block', background: '#fff', borderRadius: 12 }}
      >
        <rect x={300} y={24} width={480} height={layout.height - 48} rx={14} fill="#f8fafc" stroke="#cbd5e1" />
        <text x={540} y={48} textAnchor="middle" fontSize={12} fontWeight={700} fill="#475569">
          {projectName}
        </text>

        {layout.lines.map((l, i) => (
          <line
            key={i}
            x1={l.x1}
            y1={l.y1}
            x2={l.x2}
            y2={l.y2}
            stroke="#94a3b8"
            strokeWidth={1.3}
            markerEnd="url(#ucArrow)"
          />
        ))}

        <defs>
          <marker id="ucArrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 z" fill="#94a3b8" />
          </marker>
        </defs>

        {layout.actors.map((actor) => {
          const pos = layout.actorPos.get(actor)!;
          return (
            <g key={actor}>
              <circle cx={pos.x} cy={pos.y - 12} r={8} fill="#dbeafe" stroke="#2563eb" strokeWidth={1.4} />
              <line x1={pos.x} y1={pos.y - 4} x2={pos.x} y2={pos.y + 10} stroke="#2563eb" strokeWidth={1.4} />
              <line x1={pos.x - 10} y1={pos.y + 2} x2={pos.x + 10} y2={pos.y + 2} stroke="#2563eb" strokeWidth={1.4} />
              <line x1={pos.x} y1={pos.y + 10} x2={pos.x - 9} y2={pos.y + 22} stroke="#2563eb" strokeWidth={1.4} />
              <line x1={pos.x} y1={pos.y + 10} x2={pos.x + 9} y2={pos.y + 22} stroke="#2563eb" strokeWidth={1.4} />
              <text x={pos.x} y={pos.y + 38} textAnchor="middle" fontSize={11.5} fontWeight={700} fill="#1e293b">
                {actor}
              </text>
            </g>
          );
        })}

        {useCases.map((uc) => {
          const pos = layout.ucPos.get(uc.id)!;
          const label = `${uc.code} ${uc.title}`;
          const shown = label.length > 44 ? `${label.slice(0, 42)}…` : label;
          return (
            <g key={uc.id}>
              <ellipse
                cx={pos.x}
                cy={pos.y}
                rx={118}
                ry={17}
                fill={uc.status === 'FILLED' ? '#d1fae5' : '#fef3c7'}
                stroke={uc.status === 'FILLED' ? '#059669' : '#d97706'}
                strokeWidth={1.2}
              />
              <text x={pos.x} y={pos.y + 4} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="#0f172a">
                {shown}
              </text>
            </g>
          );
        })}
      </svg>
    </ZoomPane>
  );
}
