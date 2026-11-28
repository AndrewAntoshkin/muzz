-- Синтетические данные для проверки масштаба (~10k пользователей). ТОЛЬКО для локальной/staging-базы.
--   docker exec -i web-postgres-1 psql -U kadr -d kadr < scripts/seed-scale.sql
-- Все строки помечены префиксом `load-`; удаляются скриптом scripts/seed-scale-purge.sql.
-- Идемпотентно: повторный запуск ничего не дублирует.
BEGIN;

INSERT INTO people (slug, name, role, profession, city, verified, initials, bg, card)
SELECT 'load-a-' || n, 'Актёр ' || n, 'Актёр', CASE WHEN n % 2 = 0 THEN 'actor' ELSE 'actress' END,
       (ARRAY['Москва','СПб','Казань','Сочи'])[1 + n % 4], false, 'А', '#2c2c2b', '{}'::jsonb
FROM generate_series(1, 9000) n
ON CONFLICT (slug) DO NOTHING;

INSERT INTO people (slug, name, role, profession, city, verified, initials, bg, card)
SELECT 'load-cd-' || n, 'Кастинг ' || n, 'Кастинг-директор', 'casting',
       (ARRAY['Москва','СПб','Казань','Сочи'])[1 + n % 4], false, 'К', '#2c2c2b', '{}'::jsonb
FROM generate_series(1, 700) n
ON CONFLICT (slug) DO NOTHING;

INSERT INTO people (slug, name, role, profession, city, verified, initials, bg, card)
SELECT 'load-ag-' || n, 'Агент ' || n, 'Агент', 'agent', 'Москва', false, 'Аг', '#2c2c2b', '{}'::jsonb
FROM generate_series(1, 300) n
ON CONFLICT (slug) DO NOTHING;

INSERT INTO projects (id, slug, owner_slug, title, studio, platform, kind, status, city, cover, logline, text, details, is_demo, created_at, updated_at)
SELECT 'load-pr-' || n, 'load-project-' || n, 'load-cd-' || (1 + n % 700),
       'Проект ' || n, 'Студия ' || (n % 200), (ARRAY['Кинопоиск','Okko','KION','START','Wink','Premier'])[1 + n % 6],
       (ARRAY['Полный метр','Сериал','Документальный','Короткий метр'])[1 + n % 4],
       (ARRAY['Препродакшн','Кастинг','В производстве','Постпродакшн','Релиз'])[1 + n % 5],
       (ARRAY['Москва','СПб','Казань','Сочи'])[1 + n % 4], '', 'Логлайн проекта ' || n, 'Описание проекта ' || n || ' драма детектив',
       '{}'::jsonb, false, now() - (n || ' minutes')::interval, now()
FROM generate_series(1, 5000) n
ON CONFLICT (id) DO NOTHING;

INSERT INTO castings (id, slug, project_id, owner_slug, title, role_label, text, meta, deadline_on, status, urgent, media, facts, details, is_demo, created_at, updated_at)
SELECT 'load-ca-' || n, 'load-casting-' || n, 'load-pr-' || (1 + n % 5000), 'load-cd-' || (1 + (n % 5000) % 700),
       'Роль ' || n, (ARRAY['Главная роль','Вторая роль','Эпизод','Ведущие'])[1 + n % 4], 'Описание роли ' || n,
       (ARRAY['Москва','СПб','Казань','Сочи'])[1 + n % 4] || ' · 25–40', CURRENT_DATE + 30,
       CASE WHEN n % 10 = 0 THEN 'closed' ELSE 'open' END, n % 15 = 0, '', '[]'::jsonb, '{}'::jsonb, false,
       now() - (n || ' minutes')::interval, now()
FROM generate_series(1, 20000) n
ON CONFLICT (id) DO NOTHING;

INSERT INTO applications (id, casting_id, actor_slug, submitted_by_slug, source, kind, note, status, is_demo, created_at, updated_at)
SELECT 'load-ap-' || n, 'load-ca-' || (1 + n % 20000), 'load-a-' || (1 + n % 9000), 'load-a-' || (1 + n % 9000),
       'actor', 'selftape', 'Отклик ' || n, (ARRAY['sent','shortlist','invited','declined'])[1 + n % 4], false,
       now() - (n || ' seconds')::interval, now() - (n || ' seconds')::interval
FROM generate_series(1, 100000) n
ON CONFLICT DO NOTHING;

INSERT INTO feed_posts (id, author_slug, author_role, text, is_demo, created_at)
SELECT 'load-po-' || n, 'load-a-' || (1 + n % 9000), 'actor', 'Пост ' || n || ': что нового на площадке', false,
       now() - (n || ' seconds')::interval
FROM generate_series(1, 100000) n
ON CONFLICT (id) DO NOTHING;

INSERT INTO follows (follower_slug, target_kind, target_id, is_demo, created_at)
SELECT 'load-a-' || (1 + n % 9000), 'person', 'load-a-' || (1 + (n * 7) % 9000), false, now() - (n || ' seconds')::interval
FROM generate_series(1, 60000) n
WHERE (1 + n % 9000) <> (1 + (n * 7) % 9000)
ON CONFLICT DO NOTHING;

COMMIT;
ANALYZE;
