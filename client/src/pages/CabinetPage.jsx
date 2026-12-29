import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';

const dt = (iso) => new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

const PROVIDER_NAMES = { ecb: 'ЕЦБ', 'currency-api': 'currency-api', mixed: 'ЕЦБ + currency-api' };

// Учебные курсы никогда не подписываются именем настоящего источника.
// Старые записи без provider были только от ЕЦБ.
function sourceLabel(h) {
  if (h.source !== 'live' || h.provider === 'sample') return 'учебный';
  return `${PROVIDER_NAMES[h.provider] ?? 'ЕЦБ'}, ${h.date}`;
}

export default function CabinetPage() {
  const { user, setUser } = useAuth();
  const [profile, setProfile] = useState({ name: user.name, baseCurrency: user.baseCurrency });
  const [currencies, setCurrencies] = useState([]);
  const [sampleCurrencies, setSampleCurrencies] = useState([]);
  const [history, setHistory] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    api('/currencies').then((d) => {
      setCurrencies(d.currencies);
      setSampleCurrencies(d.sampleCurrencies ?? []);
    });
    api('/history').then((d) => setHistory(d.items));
    api('/favorites').then((d) => setFavorites(d.items));
  }, []);

  async function saveProfile(e) {
    e.preventDefault();
    try {
      const d = await api('/me', { method: 'PATCH', body: profile });
      setUser(d.user);
      setMsg('Сохранено');
    } catch (err) {
      setMsg(err.message);
    }
  }

  async function clearHistory() {
    if (!confirm('Удалить всю историю конвертаций?')) return;
    await api('/history', { method: 'DELETE' });
    setHistory([]);
  }

  async function removeFavorite(id) {
    await api(`/favorites/${id}`, { method: 'DELETE' });
    setFavorites((list) => list.filter((f) => f.id !== id));
  }

  return (
    <div className="grid">
      <section className="card">
        <h2>Профиль</h2>
        <form onSubmit={saveProfile}>
          <label>
            Имя
            <input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
          </label>
          <label>
            Основная валюта
            <select
              value={profile.baseCurrency}
              onChange={(e) => setProfile({ ...profile, baseCurrency: e.target.value })}
            >
              {!currencies.includes(profile.baseCurrency) && (
                <option value={profile.baseCurrency}>{profile.baseCurrency}</option>
              )}
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {sampleCurrencies.includes(c) ? `${c} (учебный)` : c}
                </option>
              ))}
            </select>
          </label>
          <p className="muted">Email: {user.email}</p>
          <button>Сохранить</button>
          {msg && <span className="muted"> {msg}</span>}
        </form>
      </section>

      <section className="card">
        <h2>Избранные пары</h2>
        {favorites.length === 0 ? (
          <p className="muted">Пока пусто. Добавьте пару из конвертера.</p>
        ) : (
          <ul className="list">
            {favorites.map((f) => (
              <li key={f.id}>
                {f.from} → {f.to}
                <button className="link" onClick={() => removeFavorite(f.id)}>
                  убрать
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card wide">
        <h2>История конвертаций</h2>
        {history.length === 0 ? (
          <p className="muted">Здесь появятся ваши расчёты.</p>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>Когда</th>
                  <th>Сумма</th>
                  <th>Результат</th>
                  <th>Курс</th>
                  <th>Источник</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td data-label="Когда">{dt(h.createdAt)}</td>
                    <td data-label="Сумма">
                      {h.amount} {h.from}
                    </td>
                    <td data-label="Результат">
                      {h.result} {h.to}
                    </td>
                    <td data-label="Курс">{h.rate.toFixed(4)}</td>
                    <td data-label="Источник">{sourceLabel(h)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="ghost" onClick={clearHistory}>
              Очистить историю
            </button>
          </>
        )}
      </section>
    </div>
  );
}
