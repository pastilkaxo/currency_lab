import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth.jsx';
import AuthPage from './pages/AuthPage.jsx';
import ConverterPage from './pages/ConverterPage.jsx';
import CabinetPage from './pages/CabinetPage.jsx';
import StatsPage from './pages/StatsPage.jsx';
import { ThemeProvider, ThemeToggle } from './theme.jsx';
import './styles.css';

function Protected({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="muted center">Загрузка…</p>;
  return user ? children : <Navigate to="/login" replace />;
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
          {user && (
            <button
              className="burger"
              aria-label="Меню"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
            >
              ☰
            </button>
          )}
        </div>
        {user && (
          <>
            <nav className={menuOpen ? 'open' : ''}>
              <NavLink to="/" onClick={close}>
                Конвертер
              </NavLink>
              <NavLink to="/stats" onClick={close}>
                Статистика
              </NavLink>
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
            </nav>
          </>
        )}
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
            <Route path="/" element={<Protected><ConverterPage /></Protected>} />
            <Route path="/stats" element={<Protected><StatsPage /></Protected>} />
            <Route path="/cabinet"element={<Protected><CabinetPage /></Protected>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      </AuthProvider>
    </BrowserRouter>
    </ThemeProvider>
  </StrictMode>,
);
