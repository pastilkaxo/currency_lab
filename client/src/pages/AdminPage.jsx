import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { fmtRate } from './BanksPage.jsx';

// Админ-панель (specs/007-admin-panel.md). Доступ проверяет сервер (requireAdmin);
// здесь только интерфейс.

const TABS = [
  { id: 'stats', label: 'Статистика' },
  { id: 'users', label: 'Пользователи' },
  { id: 'banks', label: 'Банки' },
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
        {tab === 'banks' && <BanksTab />}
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

// Банки и их котировки (spec 008). Курсы — PLN за 1 единицу валюты.
function BanksTab() {
  const [banks, setBanks] = useState(null);
  const [currencies, setCurrencies] = useState([]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api('/admin/banks').then((d) => setBanks(d.items)).catch((e) => setError(e.message));
    api('/banks').then((d) => setCurrencies(d.currencies)).catch(() => {});
  }, []);

  const replace = (bank) => setBanks((list) => list.map((b) => (b.id === bank.id ? bank : b)));
  async function run(fn) {
    setError('');
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }

  async function add(e) {
    e.preventDefault();
    const ok = await run(async () => {
      const bank = await api('/admin/banks', { method: 'POST', body: { name } });
      setBanks((list) => [...list, bank]);
    });
    if (ok) setName('');
  }
  const rename = (bank) => {
    const next = prompt('Новое название банка', bank.name);
    if (next && next !== bank.name) run(async () => replace(await api(`/admin/banks/${bank.id}`, { method: 'PATCH', body: { name: next } })));
  };
  const remove = (bank) => {
    if (!confirm(`Удалить банк «${bank.name}» вместе со всеми его курсами?`)) return;
    run(async () => {
      await api(`/admin/banks/${bank.id}`, { method: 'DELETE' });
      setBanks((list) => list.filter((b) => b.id !== bank.id));
    });
  };

  if (!banks) return error ? <p className="error">{error}</p> : <p className="muted">Загрузка…</p>;
  return (
    <>
      <form className="row" onSubmit={add}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Название банка, например PKO BP" aria-label="Название банка" />
        <button>Добавить банк</button>
      </form>
      {error && <p className="error">{error}</p>}
      {banks.length === 0 && <p className="muted">Банков пока нет. Добавьте первый — и введите его курсы.</p>}
      {banks.map((bank) => (
        <div key={bank.id} className="admin-bank">
          <div className="admin-bank-head">
            <h3>{bank.name}</h3>
            <button className="link" onClick={() => rename(bank)}>
              Переименовать
            </button>
            <button className="link danger" onClick={() => remove(bank)}>
              Удалить банк
            </button>
          </div>
          <BankQuotes bank={bank} currencies={currencies} run={run} onChange={replace} />
        </div>
      ))}
      <p className="muted admin-note">
        Курсы вводятся в PLN за 1 единицу валюты (для HUF и JPY — тоже за 1, например 0,012014). Покупка не может быть выше продажи.
        На бесплатном Render данные сбрасываются при каждом передеплое.
      </p>
    </>
  );
}

function BankQuotes({ bank, currencies, run, onChange }) {
  const codes = Object.keys(bank.quotes).sort();
  const firstFree = currencies.find((c) => !bank.quotes[c]) ?? currencies[0] ?? 'EUR';
  const [form, setForm] = useState({ code: firstFree, bid: '', ask: '' });

  // Выбор валюты с уже введённым курсом подставляет его в поля — так курс удобно поправить.
  function pick(code) {
    const q = bank.quotes[code];
    setForm({ code, bid: q ? String(q.bid) : '', ask: q ? String(q.ask) : '' });
  }
  async function save(e) {
    e.preventDefault();
    const ok = await run(async () =>
      onChange(await api(`/admin/banks/${bank.id}/quotes/${form.code}`, { method: 'PUT', body: { bid: form.bid, ask: form.ask } })),
    );
    if (ok) setForm((f) => ({ ...f, bid: '', ask: '' }));
  }
  const removeQuote = (code) =>
    run(async () => onChange(await api(`/admin/banks/${bank.id}/quotes/${code}`, { method: 'DELETE' })));

  return (
    <>
      {codes.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Валюта</th>
              <th>Покупка</th>
              <th>Продажа</th>
              <th>Обновлено</th>
              <th aria-label="Действия" />
            </tr>
          </thead>
          <tbody>
            {codes.map((code) => {
              const q = bank.quotes[code];
              return (
                <tr key={code}>
                  <td data-label="Валюта">{code}</td>
                  <td data-label="Покупка">{fmtRate(q.bid)}</td>
                  <td data-label="Продажа">{fmtRate(q.ask)}</td>
                  <td data-label="Обновлено" className="muted">
                    {dt(q.updatedAt)}
                  </td>
                  <td data-label="">
                    <button className="link" onClick={() => pick(code)}>
                      изменить
                    </button>
                    <button className="link danger" onClick={() => removeQuote(code)}>
                      удалить
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <form className="admin-quote-form" onSubmit={save}>
        <label>
          Валюта
          <select value={form.code} onChange={(e) => pick(e.target.value)}>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
                {bank.quotes[c] ? ' ✓' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          Покупка
          <input type="number" min="0" step="any" value={form.bid} onChange={(e) => setForm({ ...form, bid: e.target.value })} required />
        </label>
        <label>
          Продажа
          <input type="number" min="0" step="any" value={form.ask} onChange={(e) => setForm({ ...form, ask: e.target.value })} required />
        </label>
        <button className="ghost">Сохранить курс</button>
      </form>
    </>
  );
}
