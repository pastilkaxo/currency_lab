import { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react';

// Тема оформления (spec 003). Логика выбора продублирована в inline-скрипте client/index.html.
const STORAGE_KEY = 'theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

// 'light' | 'dark' — выбор пользователя; 'system' — ещё ничего не выбрано, следуем ОС.
function readMode() {
  try {
    const m = localStorage.getItem(STORAGE_KEY);
    return m === 'light' || m === 'dark' ? m : 'system';
  } catch {
    return 'system';
  }
}

const systemTheme = () => (window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light');

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const [mode, setMode] = useState(readMode);
  // tick перерисовывает, когда меняется тема ОС (пока пользователь ничего не выбрал).
  const [, setTick] = useState(0);
  const theme = mode === 'system' ? systemTheme() : mode;

  useEffect(() => {
    if (mode !== 'system') return;
    const mq = window.matchMedia(DARK_QUERY);
    const update = () => setTick((t) => t + 1);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [mode]);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (mode === 'system') return;
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      /* приватный режим браузера — просто не запоминаем */
    }
  }, [mode]);

  const toggle = () => setMode(theme === 'dark' ? 'light' : 'dark');

  return <ThemeContext.Provider value={{ theme, toggle }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme нужно вызывать внутри ThemeProvider');
  return ctx;
}

// SVG вместо символов ☀☾: системные шрифты рисуют их по-разному (в Windows ☀ похоже на звёздочку).
const svg = (children) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);
const ICONS = {
  light: svg(
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </>,
  ),
  dark: svg(<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />),
};

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const label = theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему';
  return (
    <button type="button" className="theme-toggle" onClick={toggle} aria-label={label} title={label}>
      <span aria-hidden="true" style={{ display: 'grid' }}>{ICONS[theme]}</span>
    </button>
  );
}
