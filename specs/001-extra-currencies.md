# 001 — Недостающие валюты

Статус: утверждена

## Цель
Live-курсы сейчас берутся только с frankfurter.app (ЕЦБ, ~30 валют), поэтому RUB, KZT и другие валюты СНГ недоступны. Новый пользователь получает основную валюту RUB, но конвертер USD→RUB падает, а `PATCH /me` с RUB отвечает 400. Нужно подключить второй открытый источник для недостающих валют, не смешивая учебные курсы с настоящими.

## Входит в задачу
- Второй источник без ключа — fawazahmed0 currency-api: `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/eur.json`, запасной адрес `https://latest.currency-api.pages.dev/v1/currencies/eur.json`. Ответ: `{ date, eur: { rub: 98.1, ... } }`, коды в нижнем регистре — приводим к верхнему.
- Список EXTRA (берутся только из второго источника): RUB, KZT, BYN, UAH, UZS, AMD, GEL, AZN, KGS, TJS, MDL, AED, SAR, EGP, VND, ARS, TWD. Валюты ЕЦБ по-прежнему берутся только с frankfurter.app; остальные коды из currency-api игнорируются.
- Каждый курс несёт `source` (`live` | `sample`), `date` и новое поле `provider`:
  - `ecb` — обе валюты от ЕЦБ (или одна из них EUR);
  - `currency-api` — обе валюты из EXTRA (или EXTRA ↔ EUR);
  - `mixed` — кросс-курс между валютой ЕЦБ и валютой EXTRA; `date` — более ранняя из двух дат;
  - `sample` — хотя бы одна из валют взята из учебной таблицы. Тогда и `source: 'sample'`, `date: 'sample'`.
- Учебная таблица `SAMPLE` в `server/src/rates.js` дополняется всеми EXTRA-валютами (округлённые учебные значения к EUR).
- Деградация по отдельности:
  - ЕЦБ работает, currency-api нет → валюты ЕЦБ остаются `live`, все EXTRA переходят на учебные значения, их курсы помечаются `source: 'sample'`, `provider: 'sample'`.
  - currency-api не вернул отдельную валюту из EXTRA → только она уходит на учебное значение.
  - ЕЦБ недоступен → валюты ЕЦБ на учебных значениях (как сейчас), EXTRA могут оставаться `live`.
- Отдельный кэш второго источника (10 минут, повтор через 1 минуту после сбоя) и таймаут 5 с на запрос, как у существующего.
- `GET /api/currencies` отвечает `{ currencies, date, source, providers, sampleCurrencies }`, где `providers = { ecb: { source, date }, 'currency-api': { source, date } }`, а `sampleCurrencies: string[]` — отсортированный список кодов, которые сейчас на учебных значениях (пустой массив `[]`, когда всё live; в sample-режиме — все коды, кроме EUR). Верхний `source` равен `live`, только если оба провайдера `live`, иначе `sample` (CLAUDE.md допускает только `live`/`sample`; учебные данные никогда не выдаются за настоящие).
- История конвертаций сохраняет `provider` вместе с `source` (через `db.addConversion`, формат записи расширяется).
- Клиент: `SourceBadge` принимает `provider` и показывает «Курс ЕЦБ на {date}», «Курс currency-api на {date}», «Кросс-курс ЕЦБ + currency-api на {date}»; для `sample` — по-прежнему «Учебные курсы, не настоящие». Колонка «Источник» в истории кабинета (`client/src/pages/CabinetPage.jsx`) показывает провайдера; старые записи без `provider` показываются как раньше.
- Клиент: в выпадающих списках валют конвертера коды из `sampleCurrencies` помечаются, например «RUB (учебный)».

## Не входит
- Исторические курсы и графики (спецификация 002).
- Выбор провайдера пользователем, приоритеты и сравнение источников.
- Валюты вне списка EXTRA и криптовалюты.

## Критерии приёмки
1. В live-режиме (оба источника доступны, подменённый `fetchImpl`) `currencies()` содержит RUB, KZT и остальные EXTRA, а также все валюты ЕЦБ.
2. `rate('USD', 'RUB')` = `rub / usd` из ответов, `source: 'live'`, `provider: 'mixed'`; `rate('RUB', 'KZT')` даёт `provider: 'currency-api'`; `rate('USD', 'GBP')` — `provider: 'ecb'`.
3. `POST /api/convert` USD→RUB возвращает 200 и результат; запись в истории содержит `source` и `provider`.
4. `PATCH /api/me` с `baseCurrency: 'RUB'` возвращает 200.
5. ЕЦБ доступен, currency-api отвечает ошибкой на оба адреса: `rate('USD','GBP')` — `live`/`ecb`, `rate('USD','RUB')` — `sample`/`sample`; `/currencies` отдаёт `source: 'sample'` и `providers['currency-api'].source: 'sample'`.
6. Основной адрес currency-api недоступен, запасной работает → EXTRA остаются `live`.
7. При `RATES_SOURCE=sample` все курсы, включая EXTRA, имеют `source: 'sample'`, `provider: 'sample'`; 100 USD → EUR по-прежнему 90.9091.
8. Тесты в новом `server/test/rates.test.js` используют подменённый `fetchImpl` (без сети); существующие тесты `npm test` остаются зелёными.
9. На клиенте бейдж учебных курсов никогда не показывает «Курс ЕЦБ» или «currency-api».
10. При ЕЦБ live и недоступном currency-api `/currencies` отдаёт `sampleCurrencies` со всеми 17 EXTRA-кодами, при обоих live — `[]`; в конвертере RUB показан как «RUB (учебный)», USD — без пометки.

## Ограничения
- Без ключей и новых npm-зависимостей на сервере; только встроенный `fetch`.
- Шов `createRatesProvider({ source, fetchImpl })` сохраняется, сигнатуры `currencies/rate/convert` обратно совместимы (только новые поля).
- Хранилище по-прежнему только через `server/src/db.js`.
- Сообщения пользователю — на русском.

## Открытые вопросы
- Нет.
