import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth.jsx';
import AuthPage from './pages/AuthPage.jsx';
import ConverterPage from './pages/ConverterPage.jsx';
import CabinetPage from './pages/CabinetPage.jsx';
import StatsPage from './pages/StatsPage.jsx';
import AdminPage from './pages/AdminPage.jsx';
import BanksPage from './pages/BanksPage.jsx';
import { ThemeProvider, ThemeToggle } from './theme.jsx';
import './styles.css';

function Protected({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="muted center">Загрузка…</p>;
  return user ? children : <Navigate to="/login" replace />;
}

// Только для администратора (spec 007): гость — на вход, обычный пользователь — на главную.
// Это удобство интерфейса; настоящая проверка прав — requireAdmin на сервере.
function AdminOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="muted center">Загрузка…</p>;
  if (!user) return <Navigate to="/login" replace />;
  return user.role === 'admin' ? children : <Navigate to="/" replace />;
}

// Ждёт проверки сохранённого токена, чтобы у вошедшего не мелькал гостевой вид.
function WaitAuth({ children }) {
  const { loading } = useAuth();
  return loading ? <p className="muted center">Загрузка…</p> : children;
}

function Layout({ children }) {
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const close = () => setMenuOpen(false);
  return (
    <>
      <header className="topbar">
        <span className="brand">
          <span className="logo-mark" aria-hidden="true">¤</span>
          Currency Lab
        </span>
        <div className="topbar-actions">
          <ThemeToggle />
          <button
            className="burger"
            aria-label="Меню"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            ☰
          </button>
        </div>
        <nav className={menuOpen ? 'open' : ''}>
          <NavLink to="/" onClick={close}>
            Конвертер
          </NavLink>
          <NavLink to="/stats" onClick={close}>
            Статистика
          </NavLink>
          <NavLink to="/banks" onClick={close}>
            Банки
          </NavLink>
          {user ? (
            <>
              {user.role === 'admin' && (
                <NavLink to="/admin" onClick={close}>
                  Админка
                </NavLink>
              )}
              <NavLink to="/cabinet" onClick={close}>
                Личный кабинет
              </NavLink>
              <button
                className="link"
                onClick={() => {
                  close();
                  logout();
                }}
              >
                Выйти
              </button>
            </>
          ) : (
            <NavLink to="/login" onClick={close}>
              Войти
            </NavLink>
          )}
        </nav>
      </header>
      <main>{children}</main>
    </>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ThemeProvider>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AuthProvider>
        <Layout>
          <Routes>
            <Route path="/login" element={<AuthPage />} />
            <Route path="/" element={<WaitAuth><ConverterPage /></WaitAuth>} />
            <Route path="/stats" element={<WaitAuth><StatsPage /></WaitAuth>} />
            <Route path="/banks" element={<WaitAuth><BanksPage /></WaitAuth>} />
            <Route path="/cabinet" element={<Protected><CabinetPage /></Protected>} />
            <Route path="/admin" element={<AdminOnly><AdminPage /></AdminOnly>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      </AuthProvider>
    </BrowserRouter>
    </ThemeProvider>
  </StrictMode>,
);
