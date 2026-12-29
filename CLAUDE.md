# Currency Lab

Учебный конвертер валют с личным кабинетом. Каждый модуль курса по LLM добавляет одну фичу (см. docs/ROADMAP.md — локальная папка, в git не входит, см. .gitignore).

## Стек
- server/: Node.js 22+, Express 5, ESM (`type: module`), zod для валидации, JWT для входа.
- client/: React 19 + Vite, react-router. Без TypeScript и UI-библиотек. Единственное одобренное исключение — Recharts для графиков (см. specs/002-rate-stats.md).
- Хранилище: JSON-файл `server/data/db.json` через `server/src/db.js`. Другие файлы не работают с ним напрямую.

## Команды
- `npm install` — из корня, ставит обе части.
- `npm run dev` — сервер :3001 и клиент :5173 вместе.
- `npm test` — тесты сервера (node:test). Запускай после каждого изменения в server/.

## Правила
- Новая фича начинается со спецификации в `specs/NNN-name.md` (шаблон — specs/000-base.md). Код пишется по утверждённой спецификации.
- Всё, что приходит от клиента, проверяется zod-схемой на сервере.
- Любой запрос к данным фильтруется по `req.user.id`. Пользователь не видит и не меняет чужие записи.
- Гостевой доступ (specs/006-guest-access.md): `POST /api/convert` и `GET /api/rates/history` открыты через `optionalAuth` (`publicRouter`); гостевая конвертация в историю не пишется. Всё личное (`/me`, `/history`, `/favorites`) — только через `requireAuth` (`apiRouter`). На клиенте `/` и `/stats` доступны без входа, `/cabinet` — за `Protected`.
- Админ-панель (specs/007-admin-panel.md): роль `user.role` (`user` | `admin`), маршруты `/api/admin/*` — за `requireAuth` + `requireAdmin` (`server/src/routes/admin.js`). Роль через регистрацию не задаётся; администратор создаётся при старте из `ADMIN_EMAIL`/`ADMIN_PASSWORD` (`db.ensureAdmin`). Эти значения — только в env (`server/.env`, панель Render), не в git и не в логах. Клиентская обёртка `AdminOnly` — удобство, права проверяет сервер.
- Курсы всегда несут поле `source`: `live`, `sample` или `manual` (курсы банков, введённые админом, — всегда с датой обновления). Учебные курсы нельзя показывать как настоящие.
- Курсы банков Польши (specs/008-bank-rates.md): официальная таблица C NBP — `server/src/nbp.js` (кэш 1 ч, при недоступности — учебная); котировки банков вводит админ (`/api/admin/banks*`), проверка — `server/src/banks.js`; публично `GET /api/banks?currency=` и страница `/banks`. Курсы — PLN за 1 единицу, покупка ≤ продажи. Котировки сохраняются через `PUT` — он должен оставаться в CORS.
- Секреты только в `server/.env`. Никогда не коммить .env и не логировать токены и ключи.
- Сообщения для пользователя — на русском.

## Тема оформления (specs/003-theme-toggle.md)
- Две темы: светлая и тёмная. Тёмная палитра в `styles.css` включается атрибутом `:root[data-theme='dark']`, не медиазапросом. Новые цвета задаются токенами в обоих блоках.
- Состояние темы — `client/src/theme.jsx` (`ThemeProvider`, `useTheme()`, `ThemeToggle`). Без сохранённого выбора тема следует ОС; выбор хранится в `localStorage.theme`.
- Inline-скрипт в `client/index.html` ставит `data-theme` до отрисовки (без вспышки). Его логика должна совпадать с `theme.jsx`.
- Цвета, которые задаются в JS (например, Recharts на StatsPage), берут тему из `useTheme().theme`, а не из `prefers-color-scheme`.
- Автоматическую смену темы по времени суток владелец отклонил — не предлагать снова.

## Деплой (specs/004-deploy.md)
- Клиент — GitHub Pages (https://pastilkaxo.github.io/currency_lab/), собирается `.github/workflows/pages.yml` при push в `master`. Сервер — Render по `render.yaml`.
- Сборка клиента: `VITE_BASE` (`/currency_lab/` для Pages, иначе `/`) и `VITE_API_URL` (адрес сервера; пусто — относительный `/api` через прокси Vite).
- Render: `CORS_ORIGIN=https://pastilkaxo.github.io`, `JWT_SECRET` генерирует Render. В GitHub — переменная репозитория `API_URL` (адрес Render, без `/` в конце).
- На бесплатном Render `db.json` сбрасывается при перезапуске, сервис засыпает после 15 минут простоя.

## CI/CD (specs/005-ci-cd.md)
- Push в `master` запускает только CI (`ci.yml`), он ничего не деплоит. Деплой — только тегом `vX.Y.Z` через `npm run release -- patch|minor|major` (или Run workflow в `deploy.yml`).
- Render не деплоит сам (`autoDeploy: false`): сервер выкатывает пайплайн через секрет `RENDER_DEPLOY_HOOK_URL` и ждёт, пока `/api/health` покажет нужный `commit`.
- Релиз — внешнее действие (прод и GitHub Release): запускай `npm run release` только по прямой просьбе пользователя.
- Перед коммитом изменений CI прогоняй `npm run test:ci` и `node scripts/ci-summary.mjs` локально.

## Проверка в браузере
- `chromium-cli` и Playwright в проекте нет. Работает `playwright-core`, установленный во временную папку (не в проект), с `chromium.launch({ channel: 'chrome' })` — используется установленный Chrome.
- UI-проверка с регистрацией создаёт пользователей в `server/data/db.json`. Используй адреса `@example.test` и удаляй их после проверки вместе с их `conversions` и `favorites`. Аккаунт `test@test.com` — владельца, не трогать.
- В Git Bash переменные окружения с путями и URL (`VITE_BASE=/currency_lab/`, `CORS_ORIGIN=http://...`) портит конвертация путей MSYS — задавай их в PowerShell.
- `npm start`, запущенный в фоне, оставляет дочерний node живым после выхода обёртки npm — останавливай серверы по PID процесса node.

## Git
- Репозиторий: https://github.com/pastilkaxo/currency_lab (ветка `master`, отслеживает `origin/master`).
- Автор задан локально для проекта: `pastilkaxo <vlad.lemeshok@gmail.com>`. Глобальный git-конфиг не менять.
- Вход в GitHub — через Git Credential Manager; если он запросит логин, попроси пользователя выполнить `! git ls-remote origin`. Force push не делать.
- Один коммит — одна фича (по спецификации), сообщения на русском.
- В Windows PowerShell 5.1 сообщение коммита передавай файлом: `git commit -F <файл>` (here-string в `-F -` не работает).
