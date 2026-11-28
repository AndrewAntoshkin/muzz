-- Постраничная выдача рабочего пространства (keyset по created_at, id) и граф подписок.
-- Все операторы идемпотентны: повторный прогон безопасен.

-- Каталог: видимые проекты и кастинги от новых к старым. Частичные индексы — архив в выдачу не попадает.
CREATE INDEX IF NOT EXISTS "projects_feed_idx" ON "projects" USING btree ("is_demo", "created_at" DESC, "id" DESC) WHERE "archived_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "projects_owner_feed_idx" ON "projects" USING btree ("owner_slug", "created_at" DESC, "id" DESC) WHERE "archived_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "castings_feed_idx" ON "castings" USING btree ("is_demo", "created_at" DESC, "id" DESC) WHERE "archived_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "castings_owner_feed_idx" ON "castings" USING btree ("owner_slug", "created_at" DESC, "id" DESC) WHERE "archived_at" IS NULL;
--> statement-breakpoint
-- Старые индексы покрываются новыми (и не годились для сортировки из-за archived_at/status в середине).
DROP INDEX IF EXISTS "projects_visible_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "projects_owner_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "castings_visible_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "castings_owner_idx";
--> statement-breakpoint
-- Поиск по каталогу. Выражения должны дословно совпадать с src/server/workspace/lists.ts (PROJECT_HAY / CASTING_HAY).
CREATE INDEX IF NOT EXISTS "projects_search_trgm_idx" ON "projects" USING gin (kadr_norm(title || ' ' || studio || ' ' || platform || ' ' || kind || ' ' || status || ' ' || city || ' ' || logline || ' ' || text) gin_trgm_ops) WHERE "archived_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "castings_search_trgm_idx" ON "castings" USING gin (kadr_norm(title || ' ' || role_label || ' ' || meta || ' ' || text) gin_trgm_ops) WHERE "archived_at" IS NULL;
--> statement-breakpoint
-- Отклики: «мои» (актёр), «мои предложения» (агент), «отклики на кастинг» (кастинг-директор).
CREATE INDEX IF NOT EXISTS "applications_actor_feed_idx" ON "applications" USING btree ("actor_slug", "created_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "applications_submitter_feed_idx" ON "applications" USING btree ("submitted_by_slug", "created_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "applications_casting_feed_idx" ON "applications" USING btree ("casting_id", "created_at" DESC, "id" DESC);
--> statement-breakpoint
DROP INDEX IF EXISTS "applications_actor_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "applications_submitter_idx";
--> statement-breakpoint
-- Лента: общая (от новых к старым) и по автору — для «свои + подписки».
CREATE INDEX IF NOT EXISTS "feed_posts_feed_idx" ON "feed_posts" USING btree ("is_demo", "created_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feed_posts_author_idx" ON "feed_posts" USING btree ("author_slug", "is_demo", "created_at" DESC, "id" DESC);
--> statement-breakpoint
DROP INDEX IF EXISTS "feed_posts_created_idx";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "actor_pulses_recent_idx" ON "actor_pulses" USING btree ("is_demo", "updated_at" DESC);
--> statement-breakpoint
-- Подписки: человек (любой профессии) или агентство. Без внешних ключей — как и остальное рабочее
-- пространство: демо-персоны и чистка каталога не должны ломать чужие данные.
CREATE TABLE IF NOT EXISTS "follows" (
  "follower_slug" text NOT NULL,
  "target_kind" text NOT NULL,
  "target_id" text NOT NULL,
  "is_demo" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "follows_follower_slug_target_kind_target_id_pk" PRIMARY KEY("follower_slug","target_kind","target_id"),
  CONSTRAINT "follows_kind_check" CHECK ("target_kind" IN ('person', 'agency'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "follows_target_idx" ON "follows" USING btree ("target_kind", "target_id", "is_demo");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "follows_follower_recent_idx" ON "follows" USING btree ("follower_slug", "created_at" DESC);
