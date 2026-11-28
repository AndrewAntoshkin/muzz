import { and, count, desc, eq, exists, gte, inArray, isNull, ne, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { people } from "@/db/schema";
import { todayMsk } from "@/lib/deadline";
import { escapeLike, normalizeSearchText, searchCondition, searchTokens } from "@/lib/search-query";
import type {
  AppStatus,
  ApplicationDetail,
  ApplicationPage,
  CastingDetail,
  CastingPage,
  ProjectDetail,
  ProjectPage,
} from "@/lib/workspace";
import { T, lookupPeople, visibleCasting, visibleProject } from "./common";
import { badRequest, notFound } from "./http";
import { rowToApplication, rowToCasting, rowToProject } from "./mappers";
import { beforeCursor, cut, decodeCursor, parseLimit, tsText, uniq } from "./paging";
import { reqSlug } from "./validate";
import type { Viewer } from "./viewer";

type ProjectRow = typeof T.projects.$inferSelect;
type CastingRow = typeof T.castings.$inferSelect;
type ApplicationRow = typeof T.applications.$inferSelect;
type CastingRef = { row: CastingRow; projectSlug: string };

/** Должны дословно совпадать с trigram-индексами миграции 0008, иначе Postgres уйдёт в полный перебор. */
const PROJECT_HAY = sql`kadr_norm(${T.projects.title} || ' ' || ${T.projects.studio} || ' ' || ${T.projects.platform} || ' ' || ${T.projects.kind} || ' ' || ${T.projects.status} || ' ' || ${T.projects.city} || ' ' || ${T.projects.logline} || ' ' || ${T.projects.text})`;
const CASTING_HAY = sql`kadr_norm(${T.castings.title} || ' ' || ${T.castings.roleLabel} || ' ' || ${T.castings.meta} || ' ' || ${T.castings.text})`;

/** Тот же разбор, что castingRoleKind в lib/labels.ts. */
const ROLE_KIND = sql`case
  when kadr_norm(${T.castings.roleLabel}) like '%ведущ%' then 'host'
  when kadr_norm(${T.castings.roleLabel}) like '%эпизод%' then 'episode'
  when kadr_norm(${T.castings.roleLabel}) like '%втор%' then 'second'
  when kadr_norm(${T.castings.roleLabel}) like '%главн%' then 'lead'
  else 'episode' end`;

const ROLE_KINDS = ["lead", "second", "episode", "host"] as const;
const FORMATS = ["feature", "series", "doc", "short"] as const;
const APP_STATUSES: readonly AppStatus[] = ["sent", "shortlist", "invited", "declined"];

/** Сколько кастингов подгружать вместе со страницей проектов (для плиток «N ролей»). */
const PROJECT_CASTINGS_CAP = 400;
const DETAIL_CASTINGS_CAP = 200;
const DETAIL_APPLICATIONS_CAP = 50;

/* ───────────────────────── параметры ───────────────────────── */

function textParam(params: URLSearchParams, key: string, max = 80) {
  const raw = params.get(key)?.trim() ?? "";
  if (raw.length > max) throw badRequest(`${key}: слишком длинно (максимум ${max})`);
  return raw;
}

function pickParam<T extends string>(params: URLSearchParams, key: string, allowed: readonly T[]): T | null {
  const raw = params.get(key);
  if (!raw) return null;
  if (!(allowed as readonly string[]).includes(raw)) throw badRequest(`${key}: недопустимое значение`);
  return raw as T;
}

function flagParam(params: URLSearchParams, key: string) {
  const raw = params.get(key);
  return raw === "1" || raw === "true";
}

function slugParam(params: URLSearchParams, key: string) {
  const raw = params.get(key);
  return raw ? reqSlug(raw, key) : null;
}

/** `owner=me` — свои; иначе slug владельца. */
function ownerParam(v: Viewer, params: URLSearchParams) {
  const raw = params.get("owner");
  if (!raw) return null;
  return raw === "me" ? v.slug : reqSlug(raw, "owner");
}

function contains(hay: SQL | AnyColumn, needle: string) {
  return sql`kadr_norm(${hay}) like ${`%${escapeLike(normalizeSearchText(needle))}%`}`;
}

function matchAll(hay: SQL, tokens: string[]) {
  return and(...tokens.map((t) => sql`${hay} like ${`%${escapeLike(t)}%`}`));
}

/** Кастинг открыт: не закрыт вручную и срок не прошёл (как effectiveCastingStatus). */
function openCasting(today = todayMsk()) {
  return and(eq(T.castings.status, "open"), or(isNull(T.castings.deadlineOn), gte(T.castings.deadlineOn, today)));
}

function formatCondition(format: (typeof FORMATS)[number]) {
  const k = sql`kadr_norm(${T.projects.kind})`;
  const series = sql`${k} like '%сериал%'`;
  const doc = sql`${k} like '%документ%'`;
  const short = sql`${k} like '%коротк%'`;
  if (format === "series") return series;
  if (format === "doc") return doc;
  if (format === "short") return short;
  return sql`(${k} like '%полный%' or not (${series} or ${doc} or ${short}))`;
}

/** Владельцы, чья карточка (имя, роль, город) подходит под запрос: поиск «кастинги Гнеушевой». */
function ownersMatching(tokens: string[]) {
  return db.select({ slug: people.slug }).from(people).where(searchCondition(tokens.join(" ")));
}

/* ───────────────────────── сборка DTO ───────────────────────── */

/** Отклики и предложения по кастингам; приглашения кастинг-директора — не отклики. */
export async function responseCounts(castingIds: string[]) {
  if (!castingIds.length) return new Map<string, number>();
  const rows = await db
    .select({ castingId: T.applications.castingId, n: sql<number>`count(*)::int` })
    .from(T.applications)
    .where(and(inArray(T.applications.castingId, castingIds), ne(T.applications.source, "casting")))
    .groupBy(T.applications.castingId);
  return new Map(rows.map((r) => [r.castingId, r.n]));
}

/** Кастинги и проекты в DTO одним заходом за счётчиками и именами владельцев. */
export async function hydrate(castings: CastingRef[], projects: ProjectRow[] = [], extraPeople: Iterable<string> = []) {
  const [counts, names] = await Promise.all([
    responseCounts(castings.map((c) => c.row.id)),
    lookupPeople([...castings.map((c) => c.row.ownerSlug), ...projects.map((p) => p.ownerSlug), ...extraPeople]),
  ]);
  const now = new Date();
  return {
    castings: castings.map((c) => rowToCasting(c.row, c.projectSlug, counts.get(c.row.id) ?? 0, names.get(c.row.ownerSlug)?.name, now)),
    projects: projects.map((p) => rowToProject(p, names.get(p.ownerSlug)?.name)),
    people: names,
  };
}

/** Кастинги по id вместе со своими проектами (видимые зрителю). */
export async function castingsWithProjects(v: Viewer, castingIds: string[]) {
  if (!castingIds.length) return { castingRefs: [] as CastingRef[], projectRows: [] as ProjectRow[] };
  const rows = await db
    .select({ c: T.castings, p: T.projects })
    .from(T.castings)
    .innerJoin(T.projects, eq(T.projects.id, T.castings.projectId))
    .where(and(inArray(T.castings.id, uniq(castingIds)), visibleCasting(v)));
  const projectRows = new Map(rows.map((r) => [r.p.id, r.p]));
  return { castingRefs: rows.map((r) => ({ row: r.c, projectSlug: r.p.slug })), projectRows: [...projectRows.values()] };
}

export async function projectRowsBySlug(v: Viewer, slugs: string[]) {
  if (!slugs.length) return [] as ProjectRow[];
  return db
    .select()
    .from(T.projects)
    .where(and(inArray(T.projects.slug, uniq(slugs)), visibleProject(v)));
}

function toApplications(rows: { a: ApplicationRow; castingSlug: string }[], names: Awaited<ReturnType<typeof lookupPeople>>) {
  return rows.map((r) => rowToApplication(r.a, r.castingSlug, names.get(r.a.actorSlug)));
}

/* ───────────────────────── кастинги ───────────────────────── */

export async function listCastings(v: Viewer, params: URLSearchParams): Promise<CastingPage> {
  const limit = parseLimit(params.get("limit"));
  const cursor = decodeCursor(params.get("cursor"));
  const owner = ownerParam(v, params);
  const project = slugParam(params, "project");
  const role = pickParam(params, "role", ROLE_KINDS);
  const city = textParam(params, "city", 60);
  const format = pickParam(params, "format", FORMATS);
  const platform = textParam(params, "platform", 60);
  const tokens = searchTokens(textParam(params, "q"));

  const where = and(
    visibleCasting(v),
    isNull(T.projects.archivedAt),
    format ? formatCondition(format) : undefined,
    platform ? contains(sql`${T.projects.platform} || ' ' || ${T.castings.meta}`, platform) : undefined,
    owner ? eq(T.castings.ownerSlug, owner) : undefined,
    project ? eq(T.projects.slug, project) : undefined,
    role ? sql`${ROLE_KIND} = ${role}` : undefined,
    city ? contains(sql`${T.castings.meta} || ' ' || ${T.projects.city}`, city) : undefined,
    flagParam(params, "urgent") ? eq(T.castings.urgent, true) : undefined,
    flagParam(params, "open") ? openCasting() : undefined,
    tokens.length
      ? inArray(
          T.castings.id,
          union(
            db.select({ id: T.castings.id }).from(T.castings).where(and(visibleCasting(v), matchAll(CASTING_HAY, tokens))),
            db
              .select({ id: T.castings.id })
              .from(T.castings)
              .innerJoin(T.projects, eq(T.projects.id, T.castings.projectId))
              .where(and(visibleCasting(v), visibleProject(v), matchAll(PROJECT_HAY, tokens))),
            db
              .select({ id: T.castings.id })
              .from(T.castings)
              .where(and(visibleCasting(v), inArray(T.castings.ownerSlug, ownersMatching(tokens)))),
          ),
        )
      : undefined,
  );

  const [rows, total] = await Promise.all([
    db
      .select({ c: T.castings, projectSlug: T.projects.slug, ts: tsText(T.castings.createdAt) })
      .from(T.castings)
      .innerJoin(T.projects, eq(T.projects.id, T.castings.projectId))
      .where(and(where, beforeCursor(T.castings.createdAt, T.castings.id, cursor)))
      .orderBy(desc(T.castings.createdAt), desc(T.castings.id))
      .limit(limit + 1),
    cursor
      ? undefined
      : db
          .select({ n: count() })
          .from(T.castings)
          .innerJoin(T.projects, eq(T.projects.id, T.castings.projectId))
          .where(where)
          .then((r) => r[0]?.n ?? 0),
  ]);

  const page = cut(rows, limit, (r) => ({ ts: r.ts, id: r.c.id }));
  const projectRows = await projectRowsBySlug(v, page.items.map((r) => r.projectSlug));
  const out = await hydrate(
    page.items.map((r) => ({ row: r.c, projectSlug: r.projectSlug })),
    projectRows,
  );
  return { items: out.castings, projects: out.projects, nextCursor: page.nextCursor, total };
}

export async function getCastingDetail(v: Viewer, slug: string): Promise<CastingDetail> {
  const [row] = await db
    .select({ c: T.castings, p: T.projects })
    .from(T.castings)
    .innerJoin(T.projects, eq(T.projects.id, T.castings.projectId))
    .where(and(eq(T.castings.slug, slug), visibleCasting(v)))
    .limit(1);
  if (!row) throw notFound("Кастинг не найден");

  // Владельцу — последние отклики (полный список листается через /applications?casting=…), остальным — только свои.
  const mine =
    row.c.ownerSlug === v.slug
      ? undefined
      : or(eq(T.applications.actorSlug, v.slug), eq(T.applications.submittedBySlug, v.slug));
  const appRows = await db
    .select()
    .from(T.applications)
    .where(and(eq(T.applications.castingId, row.c.id), eq(T.applications.isDemo, v.demo), mine))
    .orderBy(desc(T.applications.createdAt), desc(T.applications.id))
    .limit(DETAIL_APPLICATIONS_CAP);

  const out = await hydrate(
    [{ row: row.c, projectSlug: row.p.slug }],
    row.p.archivedAt ? [] : [row.p],
    appRows.map((a) => a.actorSlug),
  );
  return {
    casting: out.castings[0],
    project: out.projects[0] ?? null,
    applications: toApplications(
      appRows.map((a) => ({ a, castingSlug: row.c.slug })),
      out.people,
    ),
  };
}

/* ───────────────────────── проекты ───────────────────────── */

export async function listProjects(v: Viewer, params: URLSearchParams): Promise<ProjectPage> {
  const limit = parseLimit(params.get("limit"));
  const cursor = decodeCursor(params.get("cursor"));
  const owner = ownerParam(v, params);
  const format = pickParam(params, "format", FORMATS);
  const status = textParam(params, "status", 40);
  const city = textParam(params, "city", 60);
  const platform = textParam(params, "platform", 60);
  const tokens = searchTokens(textParam(params, "q"));
  const today = todayMsk();

  const where = and(
    visibleProject(v),
    owner ? eq(T.projects.ownerSlug, owner) : undefined,
    format ? formatCondition(format) : undefined,
    status ? eq(T.projects.status, status) : undefined,
    city ? contains(T.projects.city, city) : undefined,
    platform ? contains(T.projects.platform, platform) : undefined,
    flagParam(params, "open")
      ? exists(
          db
            .select({ one: sql`1` })
            .from(T.castings)
            .where(and(eq(T.castings.projectId, T.projects.id), visibleCasting(v), openCasting(today))),
        )
      : undefined,
    tokens.length
      ? inArray(
          T.projects.id,
          union(
            db.select({ id: T.projects.id }).from(T.projects).where(and(visibleProject(v), matchAll(PROJECT_HAY, tokens))),
            db
              .select({ id: T.projects.id })
              .from(T.projects)
              .where(and(visibleProject(v), inArray(T.projects.ownerSlug, ownersMatching(tokens)))),
          ),
        )
      : undefined,
  );

  const [rows, total] = await Promise.all([
    db
      .select({ p: T.projects, ts: tsText(T.projects.createdAt) })
      .from(T.projects)
      .where(and(where, beforeCursor(T.projects.createdAt, T.projects.id, cursor)))
      .orderBy(desc(T.projects.createdAt), desc(T.projects.id))
      .limit(limit + 1),
    cursor
      ? undefined
      : db
          .select({ n: count() })
          .from(T.projects)
          .where(where)
          .then((r) => r[0]?.n ?? 0),
  ]);

  const page = cut(rows, limit, (r) => ({ ts: r.ts, id: r.p.id }));
  const projectRows = page.items.map((r) => r.p);
  const castingRows = projectRows.length
    ? await db
        .select()
        .from(T.castings)
        .where(and(inArray(T.castings.projectId, projectRows.map((p) => p.id)), visibleCasting(v)))
        .orderBy(desc(T.castings.createdAt), desc(T.castings.id))
        .limit(PROJECT_CASTINGS_CAP)
    : [];
  const slugById = new Map(projectRows.map((p) => [p.id, p.slug]));
  const out = await hydrate(
    castingRows.map((row) => ({ row, projectSlug: slugById.get(row.projectId)! })),
    projectRows,
  );
  return { items: out.projects, castings: out.castings, nextCursor: page.nextCursor, total };
}

export async function getProjectDetail(v: Viewer, slug: string): Promise<ProjectDetail> {
  const [row] = await db
    .select()
    .from(T.projects)
    .where(and(eq(T.projects.slug, slug), visibleProject(v)))
    .limit(1);
  if (!row) throw notFound("Проект не найден");
  const castingRows = await db
    .select()
    .from(T.castings)
    .where(and(eq(T.castings.projectId, row.id), visibleCasting(v)))
    .orderBy(desc(T.castings.createdAt), desc(T.castings.id))
    .limit(DETAIL_CASTINGS_CAP);
  const out = await hydrate(
    castingRows.map((c) => ({ row: c, projectSlug: row.slug })),
    [row],
  );
  return { project: out.projects[0], castings: out.castings };
}

/* ───────────────────────── отклики ───────────────────────── */

/** «Мои отклики» по роли: актёр — свои, агент — свои предложения, кастинг-директор — все по своим кастингам. */
export function applicationScope(v: Viewer) {
  if (v.role === "actor") return eq(T.applications.actorSlug, v.slug);
  if (v.role === "agent") return and(eq(T.applications.submittedBySlug, v.slug), eq(T.applications.source, "agent"));
  return eq(T.castings.ownerSlug, v.slug);
}

export async function listApplications(v: Viewer, params: URLSearchParams): Promise<ApplicationPage> {
  const limit = parseLimit(params.get("limit"));
  const cursor = decodeCursor(params.get("cursor"));
  const casting = slugParam(params, "casting");
  const status = pickParam(params, "status", APP_STATUSES);
  const source = pickParam(params, "source", ["actor", "agent", "casting"] as const);

  const where = and(
    eq(T.applications.isDemo, v.demo),
    visibleCasting(v),
    applicationScope(v),
    casting ? eq(T.castings.slug, casting) : undefined,
    status ? eq(T.applications.status, status) : undefined,
    source ? eq(T.applications.source, source) : undefined,
  );

  const [rows, total] = await Promise.all([
    db
      .select({ a: T.applications, castingSlug: T.castings.slug, ts: tsText(T.applications.createdAt) })
      .from(T.applications)
      .innerJoin(T.castings, eq(T.castings.id, T.applications.castingId))
      .where(and(where, beforeCursor(T.applications.createdAt, T.applications.id, cursor)))
      .orderBy(desc(T.applications.createdAt), desc(T.applications.id))
      .limit(limit + 1),
    cursor
      ? undefined
      : db
          .select({ n: count() })
          .from(T.applications)
          .innerJoin(T.castings, eq(T.castings.id, T.applications.castingId))
          .where(where)
          .then((r) => r[0]?.n ?? 0),
  ]);

  const page = cut(rows, limit, (r) => ({ ts: r.ts, id: r.a.id }));
  const { castingRefs, projectRows } = await castingsWithProjects(
    v,
    page.items.map((r) => r.a.castingId),
  );
  const out = await hydrate(
    castingRefs,
    projectRows,
    page.items.map((r) => r.a.actorSlug),
  );
  return {
    items: toApplications(page.items, out.people),
    castings: out.castings,
    projects: out.projects,
    nextCursor: page.nextCursor,
    total,
  };
}

export async function getApplicationDetail(v: Viewer, id: string): Promise<ApplicationDetail> {
  const [row] = await db
    .select({ a: T.applications, c: T.castings, p: T.projects })
    .from(T.applications)
    .innerJoin(T.castings, eq(T.castings.id, T.applications.castingId))
    .innerJoin(T.projects, eq(T.projects.id, T.castings.projectId))
    .where(
      and(
        eq(T.applications.id, id),
        eq(T.applications.isDemo, v.demo),
        visibleCasting(v),
        or(eq(T.applications.actorSlug, v.slug), eq(T.applications.submittedBySlug, v.slug), eq(T.castings.ownerSlug, v.slug)),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Отклик не найден");
  const out = await hydrate([{ row: row.c, projectSlug: row.p.slug }], row.p.archivedAt ? [] : [row.p], [row.a.actorSlug]);
  return {
    application: toApplications([{ a: row.a, castingSlug: row.c.slug }], out.people)[0],
    casting: out.castings[0],
    project: out.projects[0] ?? null,
  };
}
