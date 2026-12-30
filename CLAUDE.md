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
- Клиент — GitHub Pages: https://pastilkaxo.github.io/currency_lab/. Сервер — Render по `render.yaml`: https://currency-lab-api.onrender.com (`/api/health` отдаёт `{ ok, version, commit }`).
- Клиент ходит на сервер через CORS: middleware `cors()` в `server/src/app.js`, разрешён только origin из `CORS_ORIGIN`. Без новых зависимостей.
- Сборка клиента: `VITE_BASE` (`/currency_lab/` для Pages, иначе `/`) и `VITE_API_URL` (адрес сервера; пусто — относительный `/api` через прокси Vite). `BrowserRouter` берёт `basename` из `import.meta.env.BASE_URL`; прямые ссылки на Pages работают через `404.html` — копию `index.html`.
- Render: `CORS_ORIGIN=https://pastilkaxo.github.io`, `JWT_SECRET` генерирует Render. На бесплатном тарифе `db.json` сбрасывается при перезапуске и передеплое, сервис засыпает после 15 минут простоя.

## CI/CD (specs/005-ci-cd.md)
- `.github/workflows/ci.yml` — на push в `master` и PR, ничего не деплоит. Три параллельные задачи: «Аудит зависимостей» (`npm audit`, только предупреждает), «Тесты сервера» (`npm run test:ci` → `reports/junit.xml`, сводка `scripts/ci-summary.mjs`), «Сборка клиента» (таблица размеров). Артефакты `test-report`, `client-dist`.
- `.github/workflows/deploy.yml` — на тег `v*` или Run workflow. Этапы по порядку: 1. CI (переиспользует `ci.yml` через `workflow_call`) → 2. сборка под Pages → 3. Render через Deploy Hook с `?ref=<sha>` и ожиданием нужного `commit` в `/api/health` (до 10 мин) → 4. Pages → 5. smoke-проверка живого сайта → 6. GitHub Release (`client-pages.zip` + `junit.xml`) → «Итог».
- Render не деплоит сам (`autoDeploy: false`). Сервер выкатывает только пайплайн.
- Релиз: `npm run release -- patch|minor|major` (`scripts/release.mjs`; проверка без тега — `--dry-run`). Это внешнее действие (прод и GitHub Release): запускай только по прямой просьбе пользователя. Откат — Run workflow на теге предыдущей версии.
- Настройки GitHub, без которых деплой падает (их делает владелец в интерфейсе GitHub, у Claude к ним доступа нет):
  - секрет `RENDER_DEPLOY_HOOK_URL` (Render → Settings → Deploy Hook). Ошибка без него: «Не задан секрет RENDER_DEPLOY_HOOK_URL»;
  - переменная `API_URL=https://currency-lab-api.onrender.com`;
  - Settings → Pages → Source: GitHub Actions;
  - Settings → Environments → `github-pages` → Deployment branches and tags: кроме `master` нужно правило **Tag `v*`**. Без него: «Tag "v0.2.0" is not allowed to deploy to github-pages due to environment protection rules».
- Упавший этап после исправления настроек перезапускается кнопкой Re-run failed jobs — новый релиз не нужен.
- Перед коммитом изменений CI прогоняй `npm run test:ci` и `node scripts/ci-summary.mjs` локально. YAML проверяй парсером, а bash из шагов `run` — через `bash -n`: в Git Bash нет `jq`, поэтому живые шаги с `jq` локально не запускаются.
- Релизы: v0.2.0 — первый релиз через пайплайн; v0.3.0 — гостевой доступ, админка, курсы банков (specs 006–008). На Render владелец задал `ADMIN_EMAIL`/`ADMIN_PASSWORD` в Environment сервиса.

## Проверка в браузере
- `chromium-cli` и Playwright в проекте нет. Работает `playwright-core`, установленный во временную папку (не в проект), с `chromium.launch({ channel: 'chrome' })` — используется установленный Chrome.
- UI-проверка с регистрацией создаёт пользователей в `server/data/db.json`. Используй адреса `@example.test` и удаляй их после проверки вместе с их `conversions` и `favorites`. Аккаунт `test@test.com` — владельца, не трогать.
- В Git Bash переменные окружения с путями и URL (`VITE_BASE=/currency_lab/`, `CORS_ORIGIN=http://...`) портит конвертация путей MSYS — задавай их в PowerShell.
- У владельца часто запущен свой `npm run dev` (сервер :3001 с `--watch-path=src` перезапускается при правках, Vite :5173). Не останавливай его. Его сервер держит базу в памяти и перезаписывает `db.json`, поэтому для UI-проверок поднимай отдельный сервер из кода проекта на свободном порту с `createDb(':memory:')`, а Vite на другом порту с `VITE_API_URL` на этот сервер (переменную задавай в PowerShell).
- `npm start`, запущенный в фоне, оставляет дочерний node живым после выхода обёртки npm — останавливай серверы по PID процесса node.

## Windows и кодировки
- Не правь файлы с кириллицей через `Get-Content`/`Set-Content` в Windows PowerShell 5.1: он читает UTF-8 как ANSI и пишет с BOM, и кириллица портится. Используй Edit/Write или node.
- Push из PowerShell выдаёт exit code 255, потому что git пишет отчёт в stderr. Успех проверяй по строке `master -> master` и `git status -sb`.

## Git
- Репозиторий: https://github.com/pastilkaxo/currency_lab (ветка `master`, отслеживает `origin/master`).
- Автор задан локально для проекта: `pastilkaxo <vlad.lemeshok@gmail.com>`. Глобальный git-конфиг не менять.
- Вход в GitHub — через Git Credential Manager; если он запросит логин, попроси пользователя выполнить `! git ls-remote origin`. Force push не делать.
- Один коммит — одна фича (по спецификации), сообщения на русском.
- В Windows PowerShell 5.1 сообщение коммита передавай файлом: `git commit -F <файл>` (here-string в `-F -` не работает).
