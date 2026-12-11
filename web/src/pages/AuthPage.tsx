import { useState } from 'react';
import { useAuth } from '../auth';
import { ApiError } from '../api';

export default function AuthPage() {
  const { login, register } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');

  const [busy, setBusy] = useState<'login' | 'register' | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [regError, setRegError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const nameInvalid = touched && regName.trim().length > 0 && regName.trim().length < 3;
  const emailInvalid = touched && regEmail.trim().length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(regEmail.trim());
  const passInvalid = touched && regPassword.length > 0 && regPassword.length < 8;

  const doLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    if (!email.trim() || !password) {
      setLoginError('Укажите email и пароль');
      return;
    }
    setBusy('login');
    try {
      await login(email.trim(), password);
    } catch (err) {
      setLoginError(
        err instanceof ApiError && err.code === 'INVALID_CREDENTIALS' ? 'Неверный email или пароль' : 'Не удалось выполнить вход. Повторите попытку.',
      );
    } finally {
      setBusy(null);
    }
  };

  const doRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setRegError(null);
    setNotice(null);
    if (regName.trim().length < 3) {
      setRegError('Укажите ФИО');
      return;
    }
    if (!regEmail.trim()) {
      setRegError('Укажите email');
      return;
    }
    if (regPassword.length < 8) {
      setRegError('Пароль должен содержать не менее 8 символов');
      return;
    }
    setBusy('register');
    try {
      await register(regName.trim(), regEmail.trim(), regPassword);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_TAKEN') setRegError('Учётная запись с данным email уже существует');
      else setRegError(err instanceof ApiError ? err.message : 'Не удалось зарегистрироваться');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-panel">
        <div className="auth-head">
          <div className="mark">A</div>
          <div>
            <h1>Archy</h1>
            <p>Информационная система проверки соответствия кода и технического задания</p>
          </div>
        </div>

        {notice && (
          <div className="alert success" style={{ margin: '18px 26px 0' }}>
            {notice}
          </div>
        )}

        <div className="auth-columns">
          <section className={`auth-box${busy !== 'register' ? ' active' : ''}`}>
            <h2 className="auth-title">Авторизация</h2>
            <p className="auth-sub">Вход для зарегистрированных пользователей</p>
            <form onSubmit={doLogin}>
              <label className="field">
                <span>Email / логин</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="user@company.ru"
                  autoComplete="email"
                />
              </label>
              <label className="field">
                <span>Пароль</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                />
              </label>
              {loginError && (
                <div className="alert error" style={{ marginBottom: 12 }}>
                  {loginError}
                </div>
              )}
              <button className="primary block lg" type="submit" disabled={busy !== null}>
                {busy === 'login' && <span className="spinner" />}
                Войти в систему
              </button>
            </form>
          </section>

          <section className={`auth-box${busy === 'register' ? ' active' : ''}`}>
            <h2 className="auth-title">Регистрация</h2>
            <p className="auth-sub">Новая учётная запись получит роль «Пользователь»</p>
            <form onSubmit={doRegister}>
              <label className="field">
                <span>ФИО *</span>
                <input
                  type="text"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  className={nameInvalid ? 'invalid' : ''}
                  placeholder="Иванов Алексей"
                  autoComplete="name"
                />
              </label>
              <label className="field">
                <span>Email *</span>
                <input
                  type="email"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  className={emailInvalid ? 'invalid' : ''}
                  placeholder="ivanov@company.ru"
                  autoComplete="email"
                />
              </label>
              <label className="field">
                <span>Пароль *</span>
                <input
                  type="password"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  className={passInvalid ? 'invalid' : ''}
                  placeholder="не менее 8 символов"
                  autoComplete="new-password"
                />
                <span className="hint">Пароль хранится в виде bcrypt-хеша</span>
              </label>
              {regError && (
                <div className="alert error" style={{ marginBottom: 12 }}>
                  {regError}
                </div>
              )}
              <button className="dark block lg" type="submit" disabled={busy !== null}>
                {busy === 'register' && <span className="spinner" />}
                Зарегистрироваться
              </button>
            </form>
          </section>
        </div>

        <div className="auth-foot">
          Демонстрационные учётные записи: <code>ivanov@company.ru</code> — пользователь, <code>support@company.ru</code> —
          поддержка, <code>admin@company.ru</code> — администратор. Пароль: <code>Archy2026</code>.
        </div>
      </div>
    </div>
  );
}
