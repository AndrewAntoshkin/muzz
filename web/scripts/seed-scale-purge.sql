-- Удаляет синтетические данные seed-scale.sql (всё с префиксом load-).
BEGIN;
DELETE FROM follows WHERE follower_slug LIKE 'load-%' OR target_id LIKE 'load-%';
DELETE FROM feed_posts WHERE id LIKE 'load-po-%';
DELETE FROM applications WHERE id LIKE 'load-ap-%';
DELETE FROM castings WHERE id LIKE 'load-ca-%';
DELETE FROM projects WHERE id LIKE 'load-pr-%';
DELETE FROM people WHERE slug LIKE 'load-%';
COMMIT;
