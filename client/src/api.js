// Тонкая обёртка над fetch: подставляет токен и превращает ошибки сервера в исключения с понятным текстом.

const TOKEN_KEY = 'currency-lab-token';
// В dev пусто: /api идёт через прокси Vite. На GitHub Pages — адрес сервера на Render (spec 004).
const API = `${import.meta.env.VITE_API_URL ?? ''}/api`;

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export async function api(path, { method = 'GET', body } = {}) {
  const token = tokenStore.get();
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error ?? `Ошибка ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}
