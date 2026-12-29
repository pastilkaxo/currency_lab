import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';

// Курсы покупки и продажи в банках Польши (specs/008-bank-rates.md).
// NBP — официальная таблица C; котировки банков вводит администратор (source: 'manual').

export const fmtRate = (v) =>
  v >= 0.1
    ? v.toLocaleString('ru-RU', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
    : v.toLocaleString('ru-RU', { maximumSignificantDigits: 4 });
const fmtPln = (v) => v.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' PLN';
const dt = (iso) => new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
const fullDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

export default function BanksPage() {
  const [params, setParams] = useSearchParams();
  const currency = (params.get('currency') || 'EUR').toUpperCase();
  const [amount, setAmount] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stale = false;
    setError('');
    api(`/banks?currency=${encodeURIComponent(currency)}`)
      .then((d) => !stale && setData(d))
      .catch((e) => {
        if (stale) return;
        // Неверная валюта в адресе — возвращаемся к EUR.
        if (e.status === 400 && currency !== 'EUR') setParams({ currency: 'EUR' }, { replace: true });
        else setError(e.message);
      });
    return () => {
      stale = true;
    };
  }, [currency, setParams]);

  const qty = Number(amount);
  const withAmount = amount !== '' && Number.isFinite(qty) && qty > 0;
  const sample = data?.nbp?.source !== 'live';

  return (
    <section className="card">
      <h1>Курсы в банках Польши</h1>
      <p className="muted banks-lead">
        Сколько злотых дадут за валюту и сколько попросят за неё в разных банках. Лучшие курсы подсвечены.
      </p>

      <div className="row banks-controls">
        <label>
          Валюта
          <select value={currency} onChange={(e) => setParams({ currency: e.target.value }, { replace: true })}>
            {(data?.currencies ?? [currency]).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          Сумма, {currency}
          <input
            type="number"
            min="0"
            step="any"
            placeholder="например, 100"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
      </div>

      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Загрузка…</p>}

      {data && data.currency === currency && (
        <>
          <table className="banks-table">
            <thead>
              <tr>
                <th>Банк</th>
                <th>Покупка</th>
                <th>Продажа</th>
                {withAmount && <th>Вы получите</th>}
                {withAmount && <th>Вы заплатите</th>}
                <th>Обновлено</th>
              </tr>
            </thead>
            <tbody>
              {data.nbp && (
                <tr className="banks-nbp">
                  <td data-label="Банк">
                    <span>
                      <strong>NBP</strong> <span className="muted">официальный курс</span>
                    </span>
                  </td>
                  <td data-label="Покупка">{fmtRate(data.nbp.bid)}</td>
                  <td data-label="Продажа">{fmtRate(data.nbp.ask)}</td>
                  {withAmount && <td data-label="Вы получите">{fmtPln(qty * data.nbp.bid)}</td>}
                  {withAmount && <td data-label="Вы заплатите">{fmtPln(qty * data.nbp.ask)}</td>}
                  <td data-label="Обновлено">
                    {sample ? <span className="badge warn">Учебные курсы, не настоящие</span> : <span className="badge">NBP, {fullDate(data.nbp.date)}</span>}
                  </td>
                </tr>
              )}
              {data.banks.map((b) => {
                const bestSell = b.id === data.best.sell;
                const bestBuy = b.id === data.best.buy;
                return (
                  <tr key={b.id}>
                    <td data-label="Банк">{b.name}</td>
                    <td data-label="Покупка" className={bestSell ? 'banks-best' : ''}>
                      <span>
                        {fmtRate(b.bid)}
                        {bestSell && <span className="banks-best-tag">лучше всего продать</span>}
                      </span>
                    </td>
                    <td data-label="Продажа" className={bestBuy ? 'banks-best' : ''}>
                      <span>
                        {fmtRate(b.ask)}
                        {bestBuy && <span className="banks-best-tag">лучше всего купить</span>}
                      </span>
                    </td>
                    {withAmount && <td data-label="Вы получите">{fmtPln(qty * b.bid)}</td>}
                    {withAmount && <td data-label="Вы заплатите">{fmtPln(qty * b.ask)}</td>}
                    <td data-label="Обновлено" className="muted">
                      {dt(b.updatedAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {data.banks.length === 0 && <p className="muted">Курсы банков по {currency} ещё не добавлены — пока показан только NBP.</p>}
          <p className="muted banks-note">
            <strong>Покупка</strong> — по этому курсу банк купит у вас {currency}, <strong>продажа</strong> — продаст вам. Курсы в PLN
            за 1 {currency}. Курсы банков вносит администратор вручную, проверяйте их перед обменом на сайте банка.
          </p>
        </>
      )}
    </section>
  );
}
