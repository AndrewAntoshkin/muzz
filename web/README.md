# Кадр — каталог и профили

Next.js (App Router) + Postgres (Drizzle). Каталог `/faces` и анкеты `/people/[slug]` читают из базы. Статические HTML-экраны (главная, кастинги, сообщения) остаются в корне репозитория.

## Локально

Нужны Node 20+ и Docker (или Neon).

```bash
cd web
cp .env.example .env.local
docker compose up -d
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

Открыть [http://localhost:3000/faces](http://localhost:3000/faces).

Без Docker — Neon connection string в `DATABASE_URL`, либо локальный Postgres (`brew services start postgresql@16`, пользователь/база `kadr`). Дальше те же `db:migrate` / `db:seed`.

## Обогащение с akter1.ru

Пачками по 10–15 карточек тянет дату рождения, агента, Кинопоиск / Vimeo / kino-teatr и фото. Пишет только то, что есть на странице агентства.

```bash
npm run db:enrich -- --limit 12 --offset 0
npm run db:enrich -- --all
```

## Auth + роли

Два слоя, их нельзя смешивать:

- **Доступ** (`users.access`): `admin` или `user`. Админ видит `/admin` и может переключать вид интерфейса.
- **Вид** (`users.role`): `actor` | `casting` | `agent`. Это продуктовая оболочка, не права. Режиссёра / продюсера добавим сюда же позже.

Регистрация создаёт `access=user` и выбранный вид. Почта обязательна: на неё уходит одноразовая ссылка подтверждения (48 часов). Пароль по-прежнему генерируется и показывается один раз. Старые аккаунты без почты добавляют её в «Настройках». Пока новый адрес не подтверждён, прежний остаётся текущим.

«Забыли пароль?» на экране входа шлёт одноразовую ссылку (30 минут) только если такая почта указана в аккаунте. Ответ один и тот же, есть ящик в базе или нет. Сброс и смена пароля увеличивают `users.token_version`: старые сессии (`kadr_session`) перестают приниматься, текущий браузер получает новую. Ссылка из письма сброса тоже подтверждает почту.

Письма идут через Resend (`RESEND_API_KEY`, `EMAIL_FROM`). Без ключа текст и ссылка пишутся в лог сервера — так удобно проверить поток локально. В проде задайте `APP_URL` (origin без пути, например `https://kadr.example`): ссылки не собираются из заголовка Host. Если `APP_URL` пуст, берётся `VERCEL_URL`.

Демо-админ `andrew` (публичный пароль) работает **только локально**. В проде демо-вход выключен, пока не задан `ALLOW_DEMO_LOGIN=1`. Настоящего админа создайте так:

```bash
ADMIN_LOGIN=ivan ADMIN_PASSWORD='длинный-пароль-от-12-символов' npm run db:create-admin
```

Чаты и отклики демо-админа пока в браузере (`is_demo`). Обычные аккаунты пишут друг другу через Postgres (`users` + `chat_*`).

Тестовые аккаунты после `npm run db:seed-auth`:

| Логин | Пароль | Доступ | Вид |
|---|---|---|---|
| `andrew` | `CadrShow26` | админ | актёр + переключатель |
| `demo` | `CadrShow26` | админ | то же (алиас) |
| `anna.kevorkova` | `demo` | пользователь | кастинг-директор |
| `natalya.gneusheva` | `demo` | пользователь | агент |
| `irina.soykina` | `demo` | пользователь | агент |

`AUTH_SECRET` обязателен в проде (16+ символов): без него приложение не запустится. На Vercel добавьте его в Project → Environment Variables, затем `db:migrate`. `db:seed-auth` создаёт тестовые аккаунты с публичными паролями — в прод их не заливайте.

## База

Postgres (Neon в проде, Docker локально) — это и есть основная БД. Сейчас в ней каталог, аккаунты, чаты и метаданные файлов. Проекты, кастинги и отклики ещё в `localStorage` демо — следующий шаг перенести их в те же таблицы.

## Realtime: чат и уведомления

- Транспорт выбирается через env: `PUSHER_*` заданы — Pusher-совместимый провайдер (Pusher/Ably/Soketi); иначе SSE (`/api/realtime/stream`) поверх Postgres LISTEN/NOTIFY; `REALTIME_PROVIDER=poll` — только опрос `/api/realtime`.
- Для SSE нужен непулированный URL БД (`REALTIME_DATABASE_URL` или `DATABASE_URL_UNPOOLED`); NOTIFY работает и через pooler, LISTEN — нет.
- Каналы приватные (`private-user-<id>`), подпись выдаётся только для своего канала.
- Уведомления: таблица `notifications` (миграция `0008`), API `/api/notifications`, `/api/notifications/read`.
- Email — хук `src/server/notifications/email.ts` (`loadMailer`).
- Проверка: два браузера под разными пользователями, `/messages`.

## Файлы

Бинарники **не** в Postgres. Метаданные — таблица `files`, байты — диск локально или Cloudflare R2.

- Сообщения: скрепка, шоурил до **200 МБ**. Браузер льёт файл напрямую (presigned PUT на R2, локально — `/api/files/:id/upload`).
- Локально без R2 файлы пишутся в `web/.data/uploads` (не коммитится).
- Прод: бакет R2 + `R2_*` в env. CORS: разрешить PUT с домена Кадра. Публичный доступ или custom domain → `R2_PUBLIC_BASE_URL`.

Цена R2: ~$0.015/ГБ хранение, отдача $0.

**Фото** отдаются только из нашего хранилища, готовыми вариантами: `img/<id>/{thumb,card,full}.{avif,webp}`
(320/640/1280 px), с `Cache-Control: immutable` на год — их можно ставить за любой CDN. Загруженные фото
профиля сжимаются сразу при загрузке, у видео браузер снимает постер. Хранилище — любое S3-совместимое
(MinIO, R2, Yandex Object Storage, Selectel) или Vercel Blob. Подробности, путь к HLS-стримингу и
ограничения — в [docs/media.md](docs/media.md).

Перенос уже существующих фото каталога (внешние ссылки и `/assets/…`) — `npm run media:migrate`
(`--plan`, dry-run по умолчанию, `--apply`). Фото из спарсенных анкет — персональные данные: до решения
по 152-ФЗ скрипт запускается только на локальной базе и сам отказывается работать с удалённой.

## Скрипты

| Команда | Что делает |
|---|---|
| `npm run dev` | копирует ассеты и поднимает Next |
| `npm run db:migrate` | применяет SQL из `drizzle/` |
| `npm run db:seed` | 78 человек с akter1 + Взметнев и команда |
| `npm run db:enrich` | дописывает поля с akter1.ru |
| `npm test` | проверки почты, токенов и писем (без базы) |

## Запуск под нагрузку (чек-лист)

Перед открытием для тысяч пользователей:

1. **Env на Vercel (Production):** `AUTH_SECRET` (обязательно), `DATABASE_URL` с **pooled**-хостом Neon (`-pooler`), `CRON_SECRET`, ключи Turnstile (`TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`), почта (`RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL` — публичный origin без пути), хранилище (`BLOB_READ_WRITE_TOKEN` или `R2_*`). `ALLOW_DEMO_LOGIN` не задавать. Без `RESEND_API_KEY` письма только в логах и до пользователей не доходят.
2. **Миграции:** `npm run db:migrate` — `0005_scale` добавляет индексы, `pg_trgm` для поиска и таблицу `rate_limits`. `0008_email_auth` добавляет почту, `token_version` и таблицы ссылок. Существующие пользователи остаются без почты, демо-вход не ломается.
3. **Админ:** `npm run db:create-admin`, затем проверьте, что `POST /api/auth/demo` отвечает 404.
4. **Neon:** тариф без scale-to-zero (или `min compute` > 0), достаточный максимум compute, включённый PITR/бэкапы.
5. **Vercel:** тариф Pro (Hobby запрещает коммерческое использование и имеет жёсткие лимиты), регион функций рядом с регионом Neon.
6. **Мониторинг:** `NEXT_PUBLIC_SENTRY_DSN` (+ `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` для source maps), аптайм-проверка на `GET /api/health`, алерты Sentry/Vercel/Neon — см. «Мониторинг и ошибки» ниже.
7. **Нагрузочный тест:** `k6 run loadtest/smoke.js` против staging (см. `loadtest/README.md`).

Аварийно закрыть регистрацию: `REGISTRATION_DISABLED=1` и redeploy.

## Мониторинг и ошибки

Всё включается переменными окружения. Без них приложение работает как обычно и ничего никуда не отправляет.

### Переменные

| Переменная | Когда читается | Зачем |
|---|---|---|
| `NEXT_PUBLIC_SENTRY_DSN` | сборка + рантайм | DSN проекта Sentry/GlitchTip. Включает SDK в браузере, Node.js и Edge. Встраивается в клиентский бандл при сборке: после изменения нужен redeploy |
| `SENTRY_DSN` | рантайм | необязательно: отдельный DSN только для сервера |
| `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | сборка + рантайм | имя окружения; по умолчанию `VERCEL_ENV` (`production` / `preview`), иначе `NODE_ENV`. `SENTRY_ENVIRONMENT` переопределяет только сервер |
| `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` | сборка + рантайм | доля трассируемых запросов, `0`–`1`; по умолчанию `0.1` в проде и `1` локально. `SENTRY_TRACES_SAMPLE_RATE` переопределяет только сервер. Ошибки отправляются всегда, без сэмплинга |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | сборка | загрузка source maps. Без них сборка проходит, но стеки из браузера будут по минифицированному коду |
| `SENTRY_URL` | сборка | адрес self-hosted Sentry или GlitchTip для загрузки source maps |
| `SENTRY_RELEASE` | сборка | своё имя релиза. По умолчанию — SHA коммита (`VERCEL_GIT_COMMIT_SHA`, `GITHUB_SHA` и т.п., иначе `git rev-parse HEAD`) |
| `LOG_LEVEL` | рантайм | `debug` / `info` / `warn` / `error`, по умолчанию `info` |
| `LOG_FORMAT` | рантайм | `json` (по умолчанию в проде) или `pretty` (по умолчанию локально) |

### Sentry

Что отправляется:

- необработанные ошибки страниц, route handlers и proxy — хук `onRequestError` в `src/instrumentation.ts`;
- 500 из API, которые код ловит сам (`src/lib/api-error.ts`), и сбои rate-limit / Turnstile (как warning);
- ошибки в браузере (`src/instrumentation-client.ts`) и падение всего интерфейса (`src/app/global-error.tsx`);
- трассы запросов и переходов с сэмплингом; `/api/health` не трассируется.

Что не отправляется. Пользователь передаётся только как `user.id`: на сервере из cookie сессии, в браузере из `useAuth()`. Имя, логин, email и IP в события не попадают. `src/lib/observability/scrub.ts` перед отправкой вычищает:

- cookie, тела запросов и заголовки вне короткого безопасного списка;
- значения SQL-параметров (Drizzle пишет их в текст ошибки);
- пароли, токены и секреты по имени поля, JWT, `Bearer …`, логин и пароль в URL;
- токены и подписи в query-параметрах, email в любых строках.

Локальные переменные стека не собираются. Отказы API 4xx и обрывы сети в браузере в Sentry не идут: интерфейс показывает их сам.

Release — SHA коммита, его подставляет `withSentryConfig` при сборке. Environment — `production` / `preview` на Vercel. Если SDK включён, при старте сервера в логе появляется `sentry enabled` (с environment и release); если DSN нет — `sentry disabled`.

Подключение на Vercel:

1. Создайте проект Next.js в Sentry (или GlitchTip) и скопируйте DSN.
2. Vercel → Project → Settings → Environment Variables (Production и Preview): `NEXT_PUBLIC_SENTRY_DSN`. Для source maps добавьте `SENTRY_AUTH_TOKEN` (Organization Auth Token), `SENTRY_ORG` и `SENTRY_PROJECT`. Вместо ручной настройки можно поставить интеграцию Sentry для Vercel: она заводит эти переменные сама.
3. Redeploy. Source maps загрузятся после `next build` и удалятся из сборки: браузер их не получает. Если загрузка не удалась, сборка не падает, в логе сборки будет предупреждение `[sentry]`.
4. Проверка: войдите админом и откройте `/api/admin/sentry-test`. В Sentry появится «Sentry test error», в логах Vercel — строка `unhandled request error` с тем же `requestId`.
5. В Sentry: Settings → Security & Privacy включите Data Scrubber и «Prevent Storing of IP Addresses» как вторую линию защиты. В Alerts заведите правила «новая проблема» и «резкий рост событий» с уведомлением на почту, в Telegram или Slack.

### Логи и ответы API

`src/lib/observability/log.ts`: `log.info / warn / error(msg, fields)`. В проде это одна JSON-строка на событие (`level`, `time`, `msg`, `route`, `requestId`, `userId`, `err` со стеком), локально — читаемый текст. Значения проходят ту же чистку, что и события Sentry.

Ошибки в route handlers (`src/lib/api-error.ts`):

- `errorResponse(err, { route })` в `catch`. Битый JSON → 400 «Некорректный запрос». `Error` с русским текстом (так в коде бросаются ошибки валидации и бизнес-правил) → 400 или переданный `status` с этим текстом. Всё остальное → 500.
- `serverErrorResponse(err, { route })` — сразу 500.
- Тело 500: `{ "error": "Что-то пошло не так. Попробуйте ещё раз.", "requestId": "…" }`. Детали ошибки остаются в логе и Sentry. `requestId` — это `x-vercel-id` на Vercel или `x-request-id` от nginx/балансировщика, иначе новый UUID. По нему ошибка ищется в Vercel → Logs и в Sentry (тег `requestId`).
- Необработанные исключения пишутся в лог как `unhandled request error` с маршрутом, `requestId`, `userId` и `digest` (код, который видит пользователь на экране ошибки).

Хранить логи дольше и алертить по ним: Vercel Log Drains (тариф Pro) в Better Stack, Axiom или Datadog, правило на `"level":"error"`.

### Health check

`GET /api/health` — публичный, без кэша:

```json
{ "status": "ok", "ok": true, "checks": { "database": { "status": "ok", "latencyMs": 4 }, "storage": { "status": "ok" } } }
```

- `200`, `"status":"ok"` — всё в порядке.
- `200`, `"status":"degraded"` — база доступна, но не настроено файловое хранилище: загрузки не пройдут.
- `503`, `"status":"down"` — база не ответила за 5 секунд или недоступна.

Причины сбоя наружу не отдаются, они в логе (`health check: database unavailable`). `HEAD /api/health` отвечает тем же кодом.

Каждая проверка делает запрос к базе. На Neon со scale-to-zero частые проверки не дают compute уснуть и расходуют часы. В проде scale-to-zero и так выключен (см. чек-лист); на preview и бесплатном тарифе ставьте интервал 10–15 минут.

### Аптайм-мониторинг

UptimeRobot (бесплатный тариф, интервал 5 минут):

1. Add New Monitor → тип **Keyword**, URL `https://<домен>/api/health`.
2. Keyword `"status":"ok"`, условие «alert when keyword not exists». Так ловятся и `down`, и `degraded`. Если нужен алерт только на падение — тип **HTTP(s)**, он срабатывает на коды не 2xx/3xx.
3. Интервал 5 минут, timeout 30 секунд. Контакты: email и Telegram.

Better Stack Uptime:

1. Monitors → Create monitor → «URL doesn't contain keyword», URL `https://<домен>/api/health`, keyword `"status":"ok"`.
2. Частота 1–3 минуты, confirmation period 1–2 минуты (не будить из-за одного сбоя), request timeout 15 секунд, регионы — Европа.
3. Escalation: email, SMS, Telegram или Slack. Там же можно сделать статус-страницу.

### Алерты Vercel и Neon

- **Vercel:** уведомления о неудачных деплоях (Settings → Notifications, интеграция со Slack). В Observability смотрите 5xx и время функций; на Pro включите оповещения об аномалиях, если они есть на тарифе. Spend Management — порог расходов. Log Drains — алерты по логам (см. выше).
- **Neon:** Monitoring показывает соединения, CPU, RAM и рабочий набор. Включите письма о лимитах и расходах. На тарифах с экспортом метрик (Datadog, OpenTelemetry → Grafana) заведите алерты: соединения близко к лимиту, CPU у потолка autoscaling. Главный сигнал «база недоступна» всё равно даёт аптайм-проверка: `/api/health` отвечает 503.

### Переезд в Россию (Yandex Cloud / Selectel)

Настройка не привязана ни к Vercel, ни к sentry.io:

- **Ошибки.** Подходит любой Sentry-совместимый приёмник: [GlitchTip](https://glitchtip.com) (open source, совместим с Sentry SDK, нужны Postgres и Redis, хватает 1–2 ГБ RAM) или self-hosted Sentry (тяжелее, от 16 ГБ RAM). DSN того же формата `https://<key>@<host>/<project>`, меняется только `NEXT_PUBLIC_SENTRY_DSN`. Для source maps задайте `SENTRY_URL` своего сервера и токен. Если ваша версия GlitchTip не принимает source maps с debug ID, не задавайте `SENTRY_AUTH_TOKEN`: ошибки придут, но со стеком по минифицированному коду. Трассы отправляются классическими транзакциями (`traceLifecycle: "static"`), их принимают и GlitchTip, и self-hosted Sentry. Session Replay и tunnel-маршрут не используются.
- **Персональные данные.** В события уходит только id пользователя. Со своим приёмником в РФ данные не покидают страну, это проще с точки зрения 152-ФЗ.
- **Окружение и релиз.** Без Vercel задайте `NEXT_PUBLIC_SENTRY_ENVIRONMENT=production`. Release берётся из `SENTRY_RELEASE`, CI-переменных (`GITHUB_SHA`, `CI_COMMIT_SHA`) или `git rev-parse HEAD` при сборке. `NEXT_PUBLIC_*` встраиваются при сборке, в Docker передавайте их как build args.
- **Логи.** JSON в stdout без доработок читают Yandex Cloud Logging, Loki, Vector и другие сборщики. Для сквозного `requestId` пусть nginx проставляет заголовок: `proxy_set_header X-Request-Id $request_id;`.
- **Аптайм.** `/api/health` подходит и для health check балансировщика или контейнера (ожидать код 200). Зарубежные мониторы не всегда достают до российских площадок; альтернатива — self-hosted [Uptime Kuma](https://github.com/louislam/uptime-kuma) или Yandex Monitoring с алертами.
