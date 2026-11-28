-- In-app уведомления (колокольчик). Все операторы идемпотентны: повторный прогон безопасен.
CREATE TABLE IF NOT EXISTS "notifications" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "type" text NOT NULL,
  "title" text NOT NULL,
  "body" text DEFAULT '' NOT NULL,
  "href" text,
  "actor_user_id" text,
  "data" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "group_key" text,
  "read_at" timestamp with time zone,
  "emailed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- Лента колокольчика: keyset-пагинация по (created_at, id) в пределах пользователя.
CREATE INDEX IF NOT EXISTS "notifications_user_created_idx" ON "notifications" USING btree ("user_id","created_at","id");
--> statement-breakpoint
-- Счётчик непрочитанного.
CREATE INDEX IF NOT EXISTS "notifications_user_unread_idx" ON "notifications" USING btree ("user_id") WHERE "read_at" IS NULL;
--> statement-breakpoint
-- Одна непрочитанная строка на группу (диалог, отклик): цель ON CONFLICT при схлопывании.
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_user_group_unread_idx" ON "notifications" USING btree ("user_id","group_key") WHERE "read_at" IS NULL AND "group_key" IS NOT NULL;
