import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ROLE_LABEL, useAuth } from '../auth';
import { IconBack, IconGrid, IconLogout, IconPulse, IconSpark, type IconComponent } from './Icons';

interface NavItem {
  to: string;
  label: string;
  icon: IconComponent;
  group: string;
  roles?: string[];
}

const GLOBAL_NAV: NavItem[] = [
  { to: '/', label: 'Проекты', icon: IconGrid, group: 'Рабочая область' },
  { to: '/settings/llm', label: 'Языковые модели', icon: IconSpark, group: 'Администрирование', roles: ['ADMIN'] },
  {
    to: '/settings/monitoring',
    label: 'Мониторинг моделей',
    icon: IconPulse,
    group: 'Администрирование',
    roles: ['SUPPORT', 'ADMIN'],
  },
];

function initials(fullName?: string): string {
  if (!fullName) return 'A';
  const parts = fullName.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || 'A';
}

export default function AppShell() {
  const { user, logout, isRole } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { projectId } = useParams();
  const [menuOpen, setMenuOpen] = useState(false);

  const inProject = Boolean(projectId) && location.pathname.startsWith('/projects/');

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  const visible = GLOBAL_NAV.filter((item) => !item.roles || isRole(...(item.roles as ('ADMIN' | 'SUPPORT' | 'USER')[])));
  const groups = [...new Set(visible.map((i) => i.group))];

  const sidebar = (
    <aside className={`sidebar${menuOpen ? ' open' : ''}`}>
      <div className="side-brand">
        <div className="mark">A</div>
        <div className="name">
          Archy
          <small>проверка соответствия кода и ТЗ</small>
        </div>
      </div>

      <div className="side-scroll">
        {inProject && (
          <NavLink to="/" className="side-back">
            <IconBack width={16} height={16} />
            Ко всем проектам
          </NavLink>
        )}

        {groups.map((group) => (
          <div key={group}>
            <div className="side-group">{group}</div>
            {visible
              .filter((i) => i.group === group)
              .map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    className={({ isActive }) => `side-link${isActive && !inProject ? ' active' : ''}`}
                  >
                    <Icon />
                    {item.label}
                  </NavLink>
                );
              })}
          </div>
        ))}

        {inProject && (
          <div>
            <div className="side-group">Текущий проект</div>
            <NavLink to={`/projects/${projectId}/use-cases`} className="side-link">
              <IconGrid />
              Открыть модель ТЗ
            </NavLink>
          </div>
        )}
      </div>

      <div className="side-foot">
        <div className="side-avatar">{initials(user?.fullName)}</div>
        <div className="side-user">
          <b>{user?.fullName}</b>
          <span>{user ? ROLE_LABEL[user.role] : ''}</span>
        </div>
        <button
          className="icon-btn"
          title="Выйти"
          aria-label="Выйти"
          onClick={async () => {
            await logout();
            navigate('/login', { replace: true });
          }}
        >
          <IconLogout />
        </button>
      </div>
    </aside>
  );

  return (
    <div className="shell">
      {sidebar}
      {menuOpen && <div className="backdrop-mobile" onClick={() => setMenuOpen(false)} />}

      <div className="main">
        <div className="mobile-bar">
          <button className="icon-btn" aria-label="Меню" onClick={() => setMenuOpen((v) => !v)}>
            ☰
          </button>
          <span className="brand">Archy</span>
        </div>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
