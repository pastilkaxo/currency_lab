import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import SourceBadge from '../components/SourceBadge.jsx';

const fmt = (n, cur) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 }).format(n) + ' ' + cur;

export default function ConverterPage() {
  const { user } = useAuth();
  const [currencies, setCurrencies] = useState([]);
  const [sampleCurrencies, setSampleCurrencies] = useState([]);
  const [favorites, setFavorites] = useState([]);
  // Гость (spec 006): пара по умолчанию USD → EUR, без избранного и истории.
  const [form, setForm] = useState({ amount: '100', from: 'USD', to: user?.baseCurrency ?? 'EUR' });
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/currencies')
      .then((d) => {
        setCurrencies(d.currencies);
        setSampleCurrencies(d.sampleCurrencies ?? []);
      })
      .catch((e) => setError(e.message));
    if (user) api('/favorites').then((d) => setFavorites(d.items)).catch(() => {});
    else setFavorites([]);
  }, [user]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function convert(e) {
    e?.preventDefault();
    setError('');
    try {
      setResult(await api('/convert', { method: 'POST', body: { ...form, amount: Number(form.amount) } }));
    } catch (err) {
      setResult(null);
      setError(err.message);
    }
  }

  async function addFavorite() {
    try {
      const fav = await api('/favorites', { method: 'POST', body: { from: form.from, to: form.to } });
      setFavorites((list) => (list.some((f) => f.id === fav.id) ? list : [...list, fav]));
    } catch (err) {
      setError(err.message);
    }
  }

  const swap = () => setForm({ ...form, from: form.to, to: form.from });

  return (
    <section className="card">
      <h1>Конвертер</h1>

      {favorites.length > 0 && (
        <div className="chips">
          {favorites.map((f) => (
            <button key={f.id} className="chip" onClick={() => setForm({ ...form, from: f.from, to: f.to })}>
              {f.from} → {f.to}
            </button>
          ))}
        </div>
      )}

      <form className="row" onSubmit={convert}>
        <input type="number" min="0" step="any" value={form.amount} onChange={set('amount')} aria-label="Сумма" />
        <CurrencySelect value={form.from} onChange={set('from')} list={currencies} sample={sampleCurrencies} label="Из" />
        <button type="button" className="ghost" onClick={swap} aria-label="Поменять местами">
          ⇄
        </button>
        <CurrencySelect value={form.to} onChange={set('to')} list={currencies} sample={sampleCurrencies} label="В" />
        <button>Посчитать</button>
      </form>

      {error && <p className="error">{error}</p>}

      {result && (
        <div className="result">
          <p className="big">
            {fmt(result.amount, result.from)} = <strong>{fmt(result.result, result.to)}</strong>
          </p>
          <p className="muted">
            1 {result.from} = {fmt(result.rate, result.to)} <SourceBadge source={result.source} provider={result.provider} date={result.date} />
          </p>
          {user ? (
            <button className="ghost" onClick={addFavorite}>
              ☆ В избранное: {result.from} → {result.to}
            </button>
          ) : (
            <p className="muted">
              <Link to="/login">Войдите</Link>, чтобы сохранять избранное и историю конвертаций.
            </p>
          )}
        </div>
      )}

      <aside className="placeholder">
        <strong>LLM-ассистент</strong> появится на шаге 2: можно будет написать «сколько будет 250 долларов в
        тенге?» обычным текстом.
      </aside>
    </section>
  );
}

// Коды на учебных значениях помечаются: «RUB (учебный)». value остаётся кодом.
function CurrencySelect({ value, onChange, list, sample, label }) {
  return (
    <select value={value} onChange={onChange} aria-label={label}>
      {!list.includes(value) && <option value={value}>{value}</option>}
      {list.map((c) => (
        <option key={c} value={c}>
          {sample.includes(c) ? `${c} (учебный)` : c}
        </option>
      ))}
    </select>
  );
}
