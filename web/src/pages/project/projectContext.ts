import { createContext, useContext } from 'react';
import type { ProjectDetail } from '../../types';

export interface ProjectContextValue {
  project: ProjectDetail;
  reloadProject: () => void;
}

/**
 * Контекст текущего проекта.
 *
 * Живёт отдельно от ProjectLayout: если компонент и хук экспортируются из
 * одного файла, Fast Refresh не может обновить модуль и перезагружает
 * страницу целиком (Vite: «useProject export is incompatible»).
 */
export const ProjectContext = createContext<ProjectContextValue | null>(null);

export function useProject(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error('useProject вне ProjectLayout');
  return ctx;
}