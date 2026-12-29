# Currency Lab

Учебный конвертер валют с личным кабинетом. На нём по шагам разбираются все темы курса по LLM: промпты, выбор модели, контекст, инструменты и MCP, субагенты, пайплайны, эвалы и безопасность. План шагов ведётся локально в `docs/ROADMAP.md` и в репозиторий не входит.

Сейчас готов **шаг 1**: вход и регистрация, конвертер, история, избранные пары, профиль с основной валютой.

Конвертер и статистика курса работают без регистрации. Вход нужен для истории конвертаций, избранных пар и профиля.

## Запуск

Нужен Node.js 22 или новее (`node -v`).

```bash
npm install
cp server/.env.example server/.env   # на Windows: copy server\.env.example server\.env
npm run dev
```

Откройте http://localhost:5173 и зарегистрируйтесь.

В `server/.env` стоит задать `JWT_SECRET`, иначе после каждого перезапуска сервера придётся входить заново.

## Админ-панель

Администратор задаётся в `server/.env` (на Render — в Environment сервиса):

```
ADMIN_EMAIL=you@example.com
ADMIN_PASSWORD=не-короче-8-символов
```

При старте сервер создаёт этот аккаунт или выдаёт ему права администратора, пароль берётся из env. Пункт «Админка» в шапке появляется после входа под этим email: статистика использования и список пользователей с удалением.

## Курсы валют

По умолчанию курсы берутся с frankfurter.app (данные ЕЦБ, без ключа). Если сервис недоступен, приложение переходит на встроенные учебные курсы и помечает их жёлтой плашкой «Учебные курсы, не настоящие». Включить учебные курсы принудительно: `RATES_SOURCE=sample` в `server/.env`.

## Тесты

```bash
npm test
```

## Деплой

- **Клиент** — GitHub Pages: https://pastilkaxo.github.io/currency_lab/
- **Сервер** — Render, по `render.yaml` (Blueprint): https://currency-lab-api.onrender.com/api/health

### CI/CD (specs/005-ci-cd.md)

| Событие | Что происходит |
| --- | --- |
| push в `master`, pull request | **CI** (`.github/workflows/ci.yml`): три параллельные задачи — «Аудит зависимостей», «Тесты сервера», «Сборка клиента». Деплоя нет. |
| тег `vX.Y.Z` или Actions → Deploy → Run workflow | **Deploy** (`.github/workflows/deploy.yml`): тесты → сборка → сервер на Render → клиент на Pages → smoke-проверка живого сайта → GitHub Release |

Каждый этап запускается только после успеха предыдущего: упавший тест останавливает выкладку.

**Выпустить релиз:**

```bash
npm run release -- patch    # или minor / major
```

Скрипт проверит, что дерево чистое, вы на `master` и ветка совпадает с `origin`, прогонит тесты, создаст коммит и тег `vX.Y.Z` и отправит их на GitHub. Проверить без создания тега: `npm run release -- patch --dry-run`.

**Отчёты:** на странице запуска в Actions есть сводка (таблица тестов, аудит, результат каждого этапа и smoke-проверки), а также артефакты `test-report` (JUnit) и `client-dist`, они хранятся 14 дней. К GitHub Release прикладываются отчёт тестов и `client-pages.zip` — та самая сборка, что ушла на Pages.

**Откат:** Actions → Deploy → Run workflow на теге предыдущей версии.

### Однократная настройка

1. Render → New → Blueprint → этот репозиторий. `JWT_SECRET` Render генерирует сам, `CORS_ORIGIN` задан в `render.yaml`.
2. Render → сервис → Settings → **Deploy Hook** → скопировать URL → GitHub → Settings → Secrets and variables → Actions → **Secrets**: `RENDER_DEPLOY_HOOK_URL`.
3. Там же, во вкладке **Variables**: `API_URL` = адрес сервиса на Render (без `/` в конце).
4. GitHub → Settings → Pages → Source: **GitHub Actions**. Для бесплатного Pages репозиторий должен быть публичным.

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
