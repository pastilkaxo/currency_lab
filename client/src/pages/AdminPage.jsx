import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';

// Админ-панель (specs/007-admin-panel.md). Доступ проверяет сервер (requireAdmin);
// здесь только интерфейс.

const TABS = [
  { id: 'stats', label: 'Статистика' },
  { id: 'users', label: 'Пользователи' },
];

const dt = (iso) => new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

export default function AdminPage() {
  const [tab, setTab] = useState('stats');
  return (
    <div className="admin">
      <section className="card">
        <h1>Админ-панель</h1>
        <div className="stats-periods" role="tablist" aria-label="Разделы админ-панели">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? 'active' : ''}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === 'stats' && <StatsTab />}
        {tab === 'users' && <UsersTab />}
      </section>
    </div>
  );
}

function StatsTab() {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/admin/stats').then(setStats).catch((e) => setError(e.message));
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!stats) return <p className="muted">Загрузка…</p>;
  const tiles = [
    ['Пользователей', stats.users],
    ['Администраторов', stats.admins],
    ['Конвертаций сегодня', stats.conversionsToday],
    ['За 7 дней', stats.conversions7d],
    ['Всего конвертаций', stats.conversionsTotal],
  ];
  return (
    <>
      <div className="admin-tiles">
        {tiles.map(([label, value]) => (
          <div key={label} className="admin-tile">
            <span className="admin-tile-value">{value.toLocaleString('ru-RU')}</span>
            <span className="muted">{label}</span>
          </div>
        ))}
      </div>
      <h2>Популярные пары</h2>
      {stats.topPairs.length === 0 ? (
        <p className="muted">Конвертаций пока нет.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Пара</th>
              <th>Конвертаций</th>
            </tr>
          </thead>
          <tbody>
            {stats.topPairs.map((p) => (
              <tr key={`${p.from}-${p.to}`}>
                <td data-label="Пара">
                  {p.from} → {p.to}
                </td>
                <td data-label="Конвертаций">{p.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted admin-note">Учитываются только конвертации вошедших пользователей: гостевые не сохраняются.</p>
    </>
  );
}

function UsersTab() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/admin/users').then((d) => setUsers(d.items)).catch((e) => setError(e.message));
  }, []);

  async function remove(u) {
    if (!confirm(`Удалить пользователя ${u.email} вместе с его историей и избранным?`)) return;
    setError('');
    try {
      await api(`/admin/users/${u.id}`, { method: 'DELETE' });
      setUsers((list) => list.filter((x) => x.id !== u.id));
    } catch (e) {
      setError(e.message);
    }
  }

  if (!users) return error ? <p className="error">{error}</p> : <p className="muted">Загрузка…</p>;
  return (
    <>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Имя</th>
            <th>Email</th>
            <th>Роль</th>
            <th>Регистрация</th>
            <th>Конвертаций</th>
            <th>Избранных</th>
            <th aria-label="Действия" />
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td data-label="Имя">{u.name}</td>
              <td data-label="Email">{u.email}</td>
              <td data-label="Роль">
                {u.role === 'admin' ? <span className="badge">администратор</span> : 'пользователь'}
              </td>
              <td data-label="Регистрация">{dt(u.createdAt)}</td>
              <td data-label="Конвертаций">{u.conversions}</td>
              <td data-label="Избранных">{u.favorites}</td>
              <td data-label="">
                {u.role !== 'admin' && u.id !== me.id && (
                  <button className="link danger" onClick={() => remove(u)}>
                    Удалить
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
