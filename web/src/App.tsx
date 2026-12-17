import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import { Loading } from './ui';
import AppShell from './components/AppShell';
import AuthPage from './pages/AuthPage';
import ProjectsPage from './pages/ProjectsPage';
import ProjectLayout from './pages/project/ProjectLayout';
import UseCasesPage from './pages/project/UseCasesPage';
import WindowsPage from './pages/project/WindowsPage';
import TransitionsPage from './pages/project/TransitionsPage';
import DataPage from './pages/project/DataPage';
import CheckPage from './pages/project/CheckPage';
import ScaffoldPage from './pages/project/ScaffoldPage';
import VerificationPage from './pages/project/VerificationPage';
import ReversePage from './pages/project/ReversePage';
import ExportPage from './pages/project/ExportPage';
import LlmSettingsPage from './pages/LlmSettingsPage';
import MonitoringPage from './pages/MonitoringPage';

const BASE_TITLE = 'Archy — проверка соответствия кода и ТЗ';

/** Заголовок вкладки по адресу: пользователь видит раздел в списке вкладок и в истории. */
const ROUTE_TITLES: { test: RegExp; title: string }[] = [
  { test: /^\/login$/, title: 'Вход' },
  { test: /^\/settings\/llm$/, title: 'Языковые модели' },
  { test: /^\/settings\/monitoring$/, title: 'Мониторинг моделей' },
  { test: /^\/projects\/\d+\/use-cases$/, title: 'Прецеденты' },
  { test: /^\/projects\/\d+\/windows$/, title: 'Макеты окон' },
  { test: /^\/projects\/\d+\/transitions$/, title: 'Карта переходов' },
  { test: /^\/projects\/\d+\/data$/, title: 'Модель данных' },
  { test: /^\/projects\/\d+\/check$/, title: 'Проверка полноты' },
  { test: /^\/projects\/\d+\/scaffold$/, title: 'Каркас' },
  { test: /^\/projects\/\d+\/verification$/, title: 'Верификация' },
  { test: /^\/projects\/\d+\/reverse$/, title: 'Обратное проектирование' },
  { test: /^\/projects\/\d+\/export$/, title: 'Экспорт ТЗ' },
  { test: /^\/projects\/\d+/, title: 'Проект' },
  { test: /^\/$/, title: 'Проекты' },
];

function usePageTitle(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    const match = ROUTE_TITLES.find((r) => r.test.test(pathname));
    document.title = match ? `${match.title} — Archy` : BASE_TITLE;
  }, [pathname]);
}

export default function App() {
  const { user, loading } = useAuth();
  usePageTitle();

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <Loading text="Проверка сессии…" />
      </div>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<AuthPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route element={<AppShell />}>
        <Route path="/" element={<ProjectsPage />} />
        <Route path="/projects/:projectId" element={<ProjectLayout />}>
          <Route index element={<Navigate to="use-cases" replace />} />
          <Route path="use-cases" element={<UseCasesPage />} />
          <Route path="windows" element={<WindowsPage />} />
          <Route path="transitions" element={<TransitionsPage />} />
          <Route path="data" element={<DataPage />} />
          <Route path="check" element={<CheckPage />} />
          <Route path="scaffold" element={<ScaffoldPage />} />
          <Route path="verification" element={<VerificationPage />} />
          <Route path="reverse" element={<ReversePage />} />
          <Route path="export" element={<ExportPage />} />
        </Route>
        <Route path="/settings/llm" element={<LlmSettingsPage />} />
        <Route path="/settings/monitoring" element={<MonitoringPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
