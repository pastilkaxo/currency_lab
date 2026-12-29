# Currency Lab

Учебный конвертер валют с личным кабинетом. На нём по шагам разбираются все темы курса по LLM: промпты, выбор модели, контекст, инструменты и MCP, субагенты, пайплайны, эвалы и безопасность. План шагов ведётся локально в `docs/ROADMAP.md` и в репозиторий не входит.

Сейчас готов **шаг 1**: вход и регистрация, конвертер, история, избранные пары, профиль с основной валютой.

## Запуск

Нужен Node.js 22 или новее (`node -v`).

```bash
npm install
cp server/.env.example server/.env   # на Windows: copy server\.env.example server\.env
npm run dev
```

Откройте http://localhost:5173 и зарегистрируйтесь.

В `server/.env` стоит задать `JWT_SECRET`, иначе после каждого перезапуска сервера придётся входить заново.

## Курсы валют

По умолчанию курсы берутся с frankfurter.app (данные ЕЦБ, без ключа). Если сервис недоступен, приложение переходит на встроенные учебные курсы и помечает их жёлтой плашкой «Учебные курсы, не настоящие». Включить учебные курсы принудительно: `RATES_SOURCE=sample` в `server/.env`.

## Тесты

```bash
npm test
```

## Деплой

- **Клиент** — GitHub Pages: https://pastilkaxo.github.io/currency_lab/. Собирается и публикуется workflow `.github/workflows/pages.yml` при каждом push в `master`.
- **Сервер** — Render, по `render.yaml` (Blueprint).

Однократная настройка:

1. Render → New → Blueprint → этот репозиторий. В переменных сервиса задать `CORS_ORIGIN=https://pastilkaxo.github.io`; `JWT_SECRET` Render генерирует сам.
2. GitHub → Settings → Secrets and variables → Actions → Variables: `API_URL` = адрес сервиса на Render (без `/` в конце).
3. GitHub → Settings → Pages → Source: **GitHub Actions**.

Ограничения бесплатного Render: `server/data/db.json` сбрасывается при перезапуске и передеплое (аккаунты и история пропадают); сервис засыпает после 15 минут простоя, первый запрос после этого идёт 30–60 секунд.

## Структура

```text
server/src/
  index.js        запуск сервера
  app.js          сборка Express-приложения и обработка ошибок
  auth.js         регистрация, вход, проверка JWT
  routes/api.js   конвертация, история, избранное, профиль
  rates.js        источник курсов (live / sample)
  db.js           хранилище в JSON-файле server/data/db.json
client/src/
  pages/          экраны: вход, конвертер, кабинет
  api.js          запросы к серверу
  auth.jsx        состояние входа
specs/            спецификации фич (spec-driven development)
CLAUDE.md         правила проекта для Claude Code
```
