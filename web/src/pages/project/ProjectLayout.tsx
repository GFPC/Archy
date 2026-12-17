import { createContext, useContext } from 'react';
import { Link, NavLink, Outlet, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { Badge, ErrorBox, Loading, useAsync } from '../../ui';
import {
  MODEL_STATUS_LABEL,
  type ModelCheckResult,
  type ProjectDetail,
} from '../../types';
import {
  IconBox,
  IconCheckList,
  IconDatabase,
  IconDoc,
  IconReverse,
  IconRoute,
  IconShield,
  IconUser,
  IconWindow,
  type IconComponent,
} from '../../components/Icons';

interface ProjectContextValue {
  project: ProjectDetail;
  reloadProject: () => void;
}

const ProjectContext = createContext<ProjectContextValue | null>(null);

export function useProject(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error('useProject вне ProjectLayout');
  return ctx;
}

interface Section {
  to: string;
  label: string;
  icon: IconComponent;
  group: string;
}

const SECTIONS: Section[] = [
  { to: 'use-cases', label: 'Прецеденты', icon: IconUser, group: 'Модель ТЗ' },
  { to: 'windows', label: 'Окна', icon: IconWindow, group: 'Модель ТЗ' },
  { to: 'transitions', label: 'Переходы', icon: IconRoute, group: 'Модель ТЗ' },
  { to: 'data', label: 'Данные', icon: IconDatabase, group: 'Модель ТЗ' },
  { to: 'check', label: 'Проверка полноты', icon: IconCheckList, group: 'Модель ТЗ' },
  { to: 'scaffold', label: 'Каркас', icon: IconBox, group: 'Работа с кодом' },
  { to: 'verification', label: 'Верификация', icon: IconShield, group: 'Работа с кодом' },
  { to: 'reverse', label: 'Обратное проектирование', icon: IconReverse, group: 'Работа с кодом' },
  { to: 'export', label: 'Экспорт ТЗ', icon: IconDoc, group: 'Экспорт' },
];

export default function ProjectLayout() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const id = Number(projectId);
  const { data, loading, error, reload } = useAsync(() => api.get<ProjectDetail>(`/projects/${id}`), [id]);

  if (loading) return <Loading text="Загрузка проекта…" />;
  if (error || !data) return <ErrorBox message={error ?? 'Проект не найден'} />;

  const check = data.modelCheck as ModelCheckResult | null;
  const groups = [...new Set(SECTIONS.map((s) => s.group))];

  return (
    <ProjectContext.Provider value={{ project: data, reloadProject: reload }}>
      <div className="topline">
        <div className="crumbs">
          <Link to="/">Проекты</Link>
          <span className="sep">/</span>
          <span>{data.name}</span>
        </div>
      </div>

      <section className="project-hero">
        <div>
          <div className="row" style={{ gap: 10 }}>
            <p className="hero-title">{data.name}</p>
            <Badge tone={data.modelStatus === 'READY' ? 'ok' : data.modelStatus === 'DRAFT' ? 'warn' : 'neutral'}>
              {MODEL_STATUS_LABEL[data.modelStatus]}
            </Badge>
            {check && check.criticalCount > 0 && <Badge tone="crit">Критичных замечаний: {check.criticalCount}</Badge>}
          </div>
        </div>
        <div className="hero-actions">
          <button onClick={() => navigate('check')}>Проверить модель</button>
          <button onClick={() => navigate('export')}>Экспорт ТЗ</button>
        </div>
      </section>

      <div className="project-layout">
        <nav className="project-nav">
          {groups.map((group) => (
            <div key={group}>
              <div className="side-group">{group}</div>
              {SECTIONS.filter((s) => s.group === group).map((s) => {
                const Icon = s.icon;
                return (
                  <NavLink key={s.to} to={s.to} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
                    <span className="ico">
                      <Icon width={17} height={17} />
                    </span>
                    <span>
                      <b>{s.label}</b>
                    </span>
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="project-body">
          <Outlet />
        </div>
      </div>
    </ProjectContext.Provider>
  );
}
