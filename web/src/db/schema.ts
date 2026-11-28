import { boolean, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import type { AccessId } from "../lib/access";
import type { FileKind } from "../lib/file-kinds";
import type { PersonCard } from "../lib/person-card";
import type { RoleId } from "../lib/roles";

export const agencies = pgTable("agencies", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  website: text("website"),
});

export const agents = pgTable("agents", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email"),
  agencyId: text("agency_id").references(() => agencies.id),
});

export const people = pgTable("people", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  role: text("role").notNull(),
  profession: text("profession").notNull(),
  city: text("city"),
  bio: text("bio"),
  imageUrl: text("image_url"),
  coverUrl: text("cover_url"),
  verified: boolean("verified").notNull().default(false),
  sourceUrl: text("source_url"),
  birthDate: date("birth_date"),
  agencyId: text("agency_id").references(() => agencies.id),
  agentId: text("agent_id").references(() => agents.id),
  hint: text("hint"),
  initials: text("initials"),
  bg: text("bg"),
  card: jsonb("card").$type<PersonCard | null>(),
}, (t) => [
  index("people_profession_name_idx").on(t.profession, t.name),
  index("people_agency_name_idx").on(t.agencyId, t.name),
  index("people_city_idx").on(t.city),
]);

export const personLinks = pgTable("person_links", {
  id: text("id").primaryKey(),
  personSlug: text("person_slug")
    .notNull()
    .references(() => people.slug, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  url: text("url").notNull(),
});

export const personPhotos = pgTable("person_photos", {
  id: text("id").primaryKey(),
  personSlug: text("person_slug")
    .notNull()
    .references(() => people.slug, { onDelete: "cascade" }),
  url: text("url").notNull(),
  sort: integer("sort").notNull().default(0),
});

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  login: text("login").notNull().unique(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  /** Product persona: actor | casting | agent. Privilege lives in `access`. */
  role: text("role").$type<RoleId>().notNull(),
  access: text("access").$type<AccessId>().notNull().default("user"),
  passwordHash: text("password_hash").notNull(),
  isDemo: boolean("is_demo").notNull().default(false),
  personSlug: text("person_slug").references(() => people.slug),
  /** Нормализованная почта (нижний регистр). Пусто у аккаунтов, созданных до почты. */
  email: text("email"),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  /** Новая почта, пока ссылка не подтверждена. Текущая `email` при этом не меняется. */
  pendingEmail: text("pending_email"),
  /** Растёт при смене пароля: JWT с меньшим `tv` перестают приниматься. */
  tokenVersion: integer("token_version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("users_person_slug_idx").on(t.personSlug),
  index("users_created_at_idx").on(t.createdAt),
  uniqueIndex("users_email_unique").on(t.email),
  uniqueIndex("users_pending_email_unique").on(t.pendingEmail),
]);

/**
 * Любой занятый адрес — и подтверждённый, и ожидающий.
 * Два столбца на `users` сами по себе не запрещают чужой pending совпасть с чужим email.
 */
export const emailClaims = pgTable("email_claims", {
  email: text("email").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
}, (t) => [
  index("email_claims_user_idx").on(t.userId),
]);

/** Одноразовые ссылки: подтверждение почты и сброс пароля. В базе только хеш токена. */
export const authTokens = pgTable("auth_tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"verify" | "reset">().notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  email: text("email").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("auth_tokens_user_kind_idx").on(t.userId, t.kind),
  index("auth_tokens_expires_idx").on(t.expiresAt),
]);

export const files = pgTable("files", {
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<FileKind>().notNull(),
  filename: text("filename").notNull(),
  mime: text("mime").notNull(),
  bytes: integer("bytes").notNull(),
  url: text("url").notNull(),
  storageKey: text("storage_key").notNull(),
  status: text("status").notNull().default("ready"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("files_owner_user_id_idx").on(t.ownerUserId),
  index("files_status_created_idx").on(t.status, t.createdAt),
]);

export const chatThreads = pgTable("chat_threads", {
  id: text("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const chatThreadMembers = pgTable(
  "chat_thread_members",
  {
    threadId: text("thread_id")
      .notNull()
      .references(() => chatThreads.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.threadId, t.userId] }),
    index("chat_thread_members_user_idx").on(t.userId, t.threadId),
  ],
);

export const chatMessages = pgTable("chat_messages", {
  id: text("id").primaryKey(),
  threadId: text("thread_id")
    .notNull()
    .references(() => chatThreads.id, { onDelete: "cascade" }),
  senderId: text("sender_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  text: text("text").notNull().default(""),
  fileId: text("file_id").references(() => files.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("chat_messages_thread_created_idx").on(t.threadId, t.createdAt),
  index("chat_messages_file_id_idx").on(t.fileId),
]);

/** Счётчики для rate-limit (см. src/lib/rate-limit.ts). */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
}, (t) => [index("rate_limits_reset_at_idx").on(t.resetAt)]);

export * from "./schema-workspace";
export * from "./schema-notifications";
