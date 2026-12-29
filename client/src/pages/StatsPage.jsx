import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useTheme } from '../theme.jsx';

// Страница «Статистика курса» (спецификация specs/002-rate-stats.md).
// Все фильтры живут в адресе страницы: ?from=USD&to=EUR,RUB&period=30d
// или ?from=USD&to=EUR&start=2026-01-01&end=2026-03-01.

const MAX_TO = 5;
const PERIODS = [
  { id: '7d', label: '7 дней' },
  { id: '30d', label: '30 дней' },
  { id: '90d', label: '90 дней' },
  { id: '1y', label: '1 год' },
];
const PERIOD_IDS = PERIODS.map((p) => p.id);

// Цвета линий: различимы между собой и читаются на светлом и тёмном фоне.
const PALETTE = {
  light: ['#4f46e5', '#0891b2', '#d97706', '#db2777', '#059669'],
  dark: ['#818cf8', '#22d3ee', '#fbbf24', '#f472b6', '#34d399'],
};

// Провайдер приходит на каждую пару (from, to); mixed — ЕЦБ для одной стороны, currency-api для другой.
const PROVIDER_LABELS = {
  ecb: 'ЕЦБ',
  'currency-api': 'currency-api',
  mixed: 'ЕЦБ + currency-api',
  sample: 'учебные',
};
const providerLabel = (p) => PROVIDER_LABELS[p] || 'другой источник';

/* ---------- Даты и числа ---------- */

function isoDate(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const today = () => isoDate(new Date());
function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return isoDate(d);
}
const toDate = (iso) => new Date(`${iso}T00:00:00`);
// Настоящая дата в формате YYYY-MM-DD (2026-02-30 не пройдёт).
function isValidIso(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = toDate(s);
  return !Number.isNaN(d.getTime()) && isoDate(d) === s;
}
const shortDate = (iso) =>
  toDate(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
const fullDate = (iso) =>
  toDate(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

function formatRate(v) {
  if (v == null) return '—';
  const abs = Math.abs(v);
  const opts = abs >= 100 ? { maximumFractionDigits: 2 } : abs >= 1 ? { maximumFractionDigits: 4 } : { maximumSignificantDigits: 4 };
  return v.toLocaleString('ru-RU', opts);
}
// «Красивый» шаг сетки оси Y: 1, 2, 2.5, 5 × 10^k; число знаков после запятой — по шагу.
function niceTicks(min, max, count) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (min === max) {
    const pad = Math.abs(min) * 0.01 || 1;
    min -= pad;
    max += pad;
  }
  const rough = (max - min) / Math.max(1, count - 1);
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = mult * mag;
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + (mult === 2.5 ? 1 : 0));
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let i = 0; lo + i * step <= hi + step / 2; i++) {
    ticks.push(Number((lo + i * step).toFixed(decimals + 2)));
  }
  return { ticks, domain: [ticks[0], ticks[ticks.length - 1]], decimals };
}
function formatFixed(v, decimals) {
  return Math.abs(v).toLocaleString('ru-RU', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function formatPct(v, digits = 2) {
  if (v == null) return '—';
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  return `${sign}${Math.abs(v).toLocaleString('ru-RU', { maximumFractionDigits: digits })}%`;
}

/* ---------- Подписка на медиазапросы ---------- */

function useMedia(query) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatch(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return match;
}

/* ---------- Фильтры в URL ---------- */

// Правила сервера для своего периода (server/src/routes/api.js): не больше 366 дней,
// для валют из currency-api — не раньше 2024-03-06.
const MAX_RANGE_DAYS = 366;
const EXTRA_MIN_DATE = '2024-03-06';
const EXTRA = new Set(['RUB', 'KZT', 'BYN', 'UAH', 'UZS', 'AMD', 'GEL', 'AZN', 'KGS', 'TJS', 'MDL', 'AED', 'SAR', 'EGP', 'VND', 'ARS', 'TWD']);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

// Текст ошибки (как у сервера) или '' — если свой период корректен.
function rangeError(from, to, start, end) {
  if (!isValidIso(start) || !isValidIso(end)) return 'Укажите обе даты';
  if (start > end) return 'Дата начала не может быть позже даты конца';
  if (end > today()) return 'Дата конца не может быть в будущем';
  if (daysBetween(start, end) > MAX_RANGE_DAYS) return `Диапазон не может быть больше ${MAX_RANGE_DAYS} дней`;
  if ([from, ...to].some((c) => EXTRA.has(c)) && start < EXTRA_MIN_DATE) {
    return `Для выбранных валют история доступна начиная с ${EXTRA_MIN_DATE}`;
  }
  return '';
}

function buildQuery(f) {
  const q = new URLSearchParams();
  q.set('from', f.from);
  q.set('to', f.to.join(','));
  if (f.custom) {
    q.set('start', f.start);
    q.set('end', f.end);
  } else {
    q.set('period', f.period || '30d');
  }
  return q;
}

// currencies: null — список ещё грузится; [] — загрузить не удалось (проверяем только формат кода).
// Неверные параметры адреса заменяются значениями по умолчанию (спецификация 002).
function useFilters(currencies) {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const ready = currencies !== null;
  const known = currencies?.length ? new Set(currencies) : null;
  const isValidCode = (c) => /^[A-Z]{3}$/.test(c) && (!known || known.has(c));

  const rawFrom = (params.get('from') || '').toUpperCase();
  const from = isValidCode(rawFrom) ? rawFrom : 'USD';
  const fallbackTo = () => {
    const base = user?.baseCurrency;
    if (base && base !== from && isValidCode(base)) return base;
    return from === 'EUR' ? 'USD' : 'EUR';
  };
  let to = [...new Set((params.get('to') || '').toUpperCase().split(',').filter(Boolean))]
    .filter((c) => c !== from && isValidCode(c))
    .slice(0, MAX_TO);
  if (to.length === 0) to = [fallbackTo()];

  const rawStart = params.get('start');
  const rawEnd = params.get('end');
  const custom = Boolean(rawStart || rawEnd) && rangeError(from, to, rawStart, rawEnd) === '';
  const start = custom ? rawStart : null;
  const end = custom ? rawEnd : null;
  const rawPeriod = params.get('period');
  const period = custom ? null : PERIOD_IDS.includes(rawPeriod) ? rawPeriod : '30d';

  function update(next) {
    setParams(buildQuery({ from, to, period, start, end, custom, ...next }), { replace: true });
  }

  // Первое открытие без параметров или исправленные параметры — пишем итоговые фильтры в адрес.
  const canonical = buildQuery({ from, to, period, start, end, custom }).toString();
  const current = params.toString();
  useEffect(() => {
    if (ready && canonical !== current) setParams(new URLSearchParams(canonical), { replace: true });
  }, [ready, canonical, current, setParams]);

  return { from, to, period, start, end, custom, update, fallbackTo, ready };
}

/* ---------- Подготовка данных для графика ---------- */

function buildSeries(points, codes) {
  if (codes.length === 1) {
    const code = codes[0];
    return points.map((p) => ({ date: p.date, raw: p.rates, [code]: p.rates[code] ?? null }));
  }
  // Несколько валют: изменение в % от первого известного значения каждой линии.
  const base = {};
  for (const code of codes) {
    const first = points.find((p) => p.rates[code] != null);
    base[code] = first ? first.rates[code] : null;
  }
  return points.map((p) => {
    const row = { date: p.date, raw: p.rates };
    for (const code of codes) {
      const v = p.rates[code];
      row[code] = v == null || !base[code] ? null : (v / base[code] - 1) * 100;
    }
    return row;
  });
}

/* ---------- Подкомпоненты ---------- */

function ChartTooltip({ active, payload, label, from, percent }) {
  if (!active || !payload?.length) return null;
  const raw = payload[0].payload.raw || {};
  return (
    <div className="stats-tooltip">
      <div className="stats-tooltip-date">{fullDate(label)}</div>
      {payload.map((item) => (
        <div key={item.dataKey} className="stats-tooltip-row">
          <span className="stats-dot" style={{ background: item.color }} />
          <strong>{item.dataKey}</strong>
          {percent && <span>{formatPct(item.value)}</span>}
          <span className="muted">
            1 {from} = {formatRate(raw[item.dataKey])} {item.dataKey}
          </span>
        </div>
      ))}
    </div>
  );
}

function SourceInfo({ data }) {
  const range = `${fullDate(data.start)} — ${fullDate(data.end)}`;
  if (data.source !== 'live') {
    return (
      <div className="stats-source">
        <span className="badge warn">Учебные курсы, не настоящие</span>
        <span className="muted">{range}</span>
      </div>
    );
  }
  const groups = {};
  for (const [code, provider] of Object.entries(data.providers || {})) {
    (groups[provider] ||= []).push(code);
  }
  return (
    <div className="stats-source">
      {Object.entries(groups).map(([provider, codes]) => (
        <span key={provider} className="badge">
          {providerLabel(provider)}: {codes.sort().join(', ')}
        </span>
      ))}
      <span className="muted">{range}</span>
    </div>
  );
}

function RateChart({ data }) {
  const dark = useTheme().theme === 'dark';
  const mobile = useMedia('(max-width: 640px)');
  const codes = data.to;
  const percent = codes.length > 1;
  const series = useMemo(() => buildSeries(data.points, codes), [data, codes]);
  const scale = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    for (const row of series) {
      for (const code of codes) {
        const v = row[code];
        if (v == null || !Number.isFinite(v)) continue;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    return niceTicks(min, max, mobile ? 4 : 6);
  }, [series, codes, mobile]);
  const tickFormatter = (v) => {
    if (!scale) return percent ? formatPct(v, 1) : formatRate(v);
    const sign = v > 0 && percent ? '+' : v < 0 ? '−' : '';
    return `${sign}${formatFixed(v, scale.decimals)}${percent ? '%' : ''}`;
  };
  const colors = dark ? PALETTE.dark : PALETTE.light;
  const axis = { fill: dark ? '#94a3b8' : '#64748b', fontSize: 12 };
  const grid = dark ? '#1f2a44' : '#e2e8f0';

  return (
    <div className="stats-chart">
      <ResponsiveContainer width="100%" height={mobile ? 260 : 360}>
        <LineChart data={series} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={grid} strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={shortDate}
            tick={axis}
            tickLine={false}
            axisLine={{ stroke: grid }}
            minTickGap={24}
          />
          <YAxis
            domain={scale ? scale.domain : ['auto', 'auto']}
            ticks={scale ? scale.ticks : undefined}
            interval={0}
            tickFormatter={tickFormatter}
            tick={axis}
            tickLine={false}
            axisLine={false}
            width={mobile ? 56 : 72}
            label={
              percent && !mobile
                ? { value: 'Изменение, %', angle: -90, position: 'insideLeft', fill: axis.fill, fontSize: 12 }
                : undefined
            }
          />
          <Tooltip content={<ChartTooltip from={data.from} percent={percent} />} />
          <Legend wrapperStyle={{ fontSize: 13, fontWeight: 600 }} />
          {codes.map((code, i) => (
            <Line
              key={code}
              type="monotone"
              dataKey={code}
              name={code}
              stroke={colors[i % colors.length]}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ---------- Страница ---------- */

export default function StatsPage() {
  const { user } = useAuth();
  const [currencies, setCurrencies] = useState(null);
  const { from, to, period, start, end, custom, update, fallbackTo, ready } = useFilters(currencies);
  const [favorites, setFavorites] = useState([]);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [dateError, setDateError] = useState('');

  useEffect(() => {
    api('/currencies')
      .then((d) => setCurrencies(d.currencies || []))
      .catch((e) => {
        setCurrencies([]);
        setError(e.message);
      });
    // Избранное есть только у вошедших (spec 006).
    if (user) api('/favorites').then((d) => setFavorites(d.items)).catch(() => {});
    else setFavorites([]);
  }, [user]);

  // Строка запроса к серверу; меняется только при смене фильтров.
  const query = useMemo(() => {
    const q = new URLSearchParams({ from, to: to.join(',') });
    if (custom) {
      q.set('start', start);
      q.set('end', end);
    } else {
      q.set('period', period);
    }
    return q.toString();
  }, [from, to.join(','), period, start, end, custom]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Пока список валют не загружен, параметры из адреса не проверены — запрос не отправляем.
    if (!ready) return undefined;
    let stale = false;
    setLoading(true);
    setError('');
    api(`/rates/history?${query}`)
      .then((d) => {
        if (!stale) setData(d);
      })
      .catch((e) => {
        if (!stale) {
          setError(e.message);
          setData(null);
        }
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [query, ready]);

  const primary = to[0];
  const extras = to.slice(1);
  const limitReached = to.length >= MAX_TO;
  const addable = (currencies || []).filter((c) => c !== from && !to.includes(c));
  const list = currencies?.length ? currencies : [...new Set([from, ...to])];

  function changeFrom(code) {
    let next = to.filter((c) => c !== code);
    if (next.length === 0) next = [code === 'EUR' ? 'USD' : 'EUR'];
    update({ from: code, to: next });
  }
  function changePrimary(code) {
    update({ to: [code, ...extras.filter((c) => c !== code)] });
  }
  function swap() {
    update({ from: primary, to: [from, ...extras.filter((c) => c !== from)] });
  }
  function addExtra(code) {
    if (code && !limitReached) update({ to: [...to, code] });
  }
  function removeExtra(code) {
    const next = to.filter((c) => c !== code);
    update({ to: next.length ? next : [fallbackTo()] });
  }
  function setPreset(id) {
    setDateError('');
    update({ custom: false, period: id, start: null, end: null });
  }
  function setCustom() {
    setDateError('');
    if (!custom) update({ custom: true, start: daysAgo(30), end: today() });
  }
  // Ручная правка дат: неверный диапазон не отправляем на сервер, а объясняем на месте.
  function changeDates(next) {
    const s = next.start ?? start;
    const e = next.end ?? end;
    const msg = rangeError(from, to, s, e);
    setDateError(msg);
    if (!msg) update({ start: s, end: e });
  }

  const hasPoints = data?.points?.length > 0;

  return (
    <div className="stats">
      <section className="card">
        <h1>Статистика курса</h1>

        {favorites.length > 0 && (
          <>
            <p className="stats-label">Избранные пары</p>
            <div className="chips">
              {favorites.map((f) => (
                <button
                  key={f.id}
                  className={`chip${f.from === from && to.length === 1 && f.to === primary ? ' active' : ''}`}
                  onClick={() => update({ from: f.from, to: [f.to] })}
                >
                  {f.from} → {f.to}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="row stats-pair">
          <label>
            Из
            <select value={from} onChange={(e) => changeFrom(e.target.value)}>
              {list.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <button className="ghost" onClick={swap} aria-label="Поменять местами" title="Поменять местами">
            ⇄
          </button>
          <label>
            В
            <select value={primary} onChange={(e) => changePrimary(e.target.value)}>
              {list
                .filter((c) => c !== from)
                .map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
            </select>
          </label>
        </div>

        <p className="stats-label">Сравнение (до {MAX_TO} валют)</p>
        <div className="chips stats-compare">
          <span className="chip active" title="Основная валюта пары">
            {primary}
          </span>
          {extras.map((c) => (
            <button key={c} className="chip removable" onClick={() => removeExtra(c)} aria-label={`Убрать ${c}`}>
              {c} <span aria-hidden="true">×</span>
            </button>
          ))}
          {!limitReached && addable.length > 0 && (
            <select
              className="stats-add"
              value=""
              onChange={(e) => addExtra(e.target.value)}
              aria-label="Добавить валюту для сравнения"
            >
              <option value="">+ Добавить валюту</option>
              {addable.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </div>
        {limitReached && <p className="muted stats-hint">Можно сравнить не больше {MAX_TO} валют — уберите одну, чтобы добавить другую.</p>}

        <p className="stats-label">Период</p>
        <div className="stats-periods" role="group" aria-label="Период">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              className={!custom && period === p.id ? 'active' : ''}
              aria-pressed={!custom && period === p.id}
              onClick={() => setPreset(p.id)}
            >
              {p.label}
            </button>
          ))}
          <button className={custom ? 'active' : ''} aria-pressed={custom} onClick={setCustom}>
            Свой период
          </button>
        </div>
        {custom && (
          <div className="row stats-dates">
            <label>
              С
              <input
                type="date"
                value={start}
                max={end || today()}
                onChange={(e) => e.target.value && changeDates({ start: e.target.value })}
              />
            </label>
            <label>
              По
              <input
                type="date"
                value={end}
                min={start}
                max={today()}
                onChange={(e) => e.target.value && changeDates({ end: e.target.value })}
              />
            </label>
          </div>
        )}
        {custom && dateError && <p className="error">{dateError}</p>}
      </section>

      <section className="card stats-result" aria-busy={loading}>
        <h2>
          {from} → {to.join(', ')}
          {to.length > 1 && <span className="muted stats-sub"> · изменение в % от начала периода</span>}
        </h2>

        {error && <p className="error">{error}</p>}

        {!error && !data && (loading || !ready) && <p className="muted stats-empty">Загрузка…</p>}

        {data && !hasPoints && !loading && <p className="muted stats-empty">Нет данных за выбранный период</p>}

        {data && hasPoints && (
          <div className={loading ? 'stats-loading' : ''}>
            <RateChart data={data} />
          </div>
        )}
        {data && loading && hasPoints && <p className="muted stats-note">Обновляем…</p>}

        {data && !error && <SourceInfo data={data} />}
      </section>
    </div>
  );
}
