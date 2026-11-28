import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { agencies } from "@/db/schema";
import { agencyDisplayName, getAgencyRow, isSourceAgency } from "@/lib/agencies-db";
import type {
  FeedMode,
  FeedPage,
  FeedPost,
  FollowEntry,
  FollowKind,
  FollowStatus,
  Page,
  PersonBrief,
} from "@/lib/workspace";
import { T, lookupPeople, requirePerson } from "./common";
import { badRequest, conflict, notFound } from "./http";
import { beforeCursor, cut, decodeCursor, parseLimit, tsText, type Cursor } from "./paging";
import { oneOf, optBool, reqId, reqSlug } from "./validate";
import type { Viewer } from "./viewer";

export const FOLLOW_KINDS = ["person", "agency"] as const satisfies readonly FollowKind[];

/** Лента собирается pull-моделью (по запросу на автора), поэтому число подписок ограничено. */
export const MAX_FOLLOWS = 1000;

const FEED_PAGE = 20;
const SUGGESTIONS = 6;
/** Кандидаты в «Кого читать» — недавние авторы; кэш на инстанс, данные не персональные. */
const ACTIVE_AUTHORS_TTL_MS = 60_000;
const ACTIVE_AUTHORS_WINDOW = 1000;

type PostFields = { id: string; authorSlug: string; authorRole: string; text: string; createdAt: Date };
type People = Awaited<ReturnType<typeof lookupPeople>>;

export function toPost(r: PostFields, people: People): FeedPost {
  const a = people.get(r.authorSlug);
  return {
    id: r.id,
    authorSlug: r.authorSlug,
    authorRole: r.authorRole as FeedPost["authorRole"],
    authorName: a?.name ?? "Участник",
    authorAvatar: a?.avatar ?? "",
    text: r.text,
    createdAt: r.createdAt.getTime(),
  };
}

/* ───────────────────────── подписки ───────────────────────── */

function mine(v: Viewer) {
  return and(eq(T.follows.followerSlug, v.slug), eq(T.follows.isDemo, v.demo));
}

export async function countFollowing(v: Pick<Viewer, "slug" | "demo">) {
  const [row] = await db
    .select({ n: count() })
    .from(T.follows)
    .where(and(eq(T.follows.followerSlug, v.slug), eq(T.follows.isDemo, v.demo)));
  return row?.n ?? 0;
}

export async function countFollowers(demo: boolean, kind: FollowKind, id: string) {
  const [row] = await db
    .select({ n: count() })
    .from(T.follows)
    .where(and(eq(T.follows.targetKind, kind), eq(T.follows.targetId, id), eq(T.follows.isDemo, demo)));
  return row?.n ?? 0;
}

function parseTarget(kind: unknown, id: unknown) {
  const k = oneOf(kind, FOLLOW_KINDS, "kind");
  return { kind: k, id: k === "person" ? reqSlug(id, "id") : reqId(id) };
}

export function targetFromParams(params: URLSearchParams) {
  return parseTarget(params.get("kind") ?? undefined, params.get("id") ?? undefined);
}

/** На кого можно подписаться: существующий человек (не сам зритель) или агентство, но не агрегатор-источник. */
async function requireTarget(v: Viewer, kind: FollowKind, id: string) {
  if (kind === "person") {
    if (id === v.slug) throw badRequest("Нельзя подписаться на самого себя");
    await requirePerson(id);
    return;
  }
  if (isSourceAgency(id)) throw badRequest("Это источник данных, а не агентство");
  if (!(await getAgencyRow(id))) throw notFound("Агентство не найдено");
}

export async function followStatus(v: Viewer, kind: FollowKind, id: string): Promise<FollowStatus> {
  const [own, followers, follows] = await Promise.all([
    db
      .select({ one: sql<number>`1` })
      .from(T.follows)
      .where(and(mine(v), eq(T.follows.targetKind, kind), eq(T.follows.targetId, id)))
      .limit(1),
    countFollowers(v.demo, kind, id),
    kind === "person" ? countFollowing({ slug: id, demo: v.demo }) : Promise.resolve(0),
  ]);
  return { kind, id, following: own.length > 0, followers, follows };
}

export async function setFollow(v: Viewer, body: Record<string, unknown>): Promise<FollowStatus> {
  const { kind, id } = parseTarget(body.kind, body.id);
  const on = optBool(body.on, "on") !== false;
  if (on) {
    await requireTarget(v, kind, id);
    if ((await countFollowing(v)) >= MAX_FOLLOWS) {
      throw conflict(`Можно подписаться не больше чем на ${MAX_FOLLOWS} аккаунтов`);
    }
    await db
      .insert(T.follows)
      .values({ followerSlug: v.slug, targetKind: kind, targetId: id, isDemo: v.demo })
      .onConflictDoNothing();
  } else {
    await db.delete(T.follows).where(and(mine(v), eq(T.follows.targetKind, kind), eq(T.follows.targetId, id)));
  }
  return followStatus(v, kind, id);
}

const FOLLOW_KEY = sql<string>`${T.follows.targetKind} || ':' || ${T.follows.targetId}`;

/** Мои подписки, свежие сверху. */
export async function listFollowing(v: Viewer, params: URLSearchParams): Promise<Page<FollowEntry>> {
  const limit = parseLimit(params.get("limit"), 50);
  const cursor = decodeCursor(params.get("cursor"));
  const rows = await db
    .select({ f: T.follows, key: FOLLOW_KEY, ts: tsText(T.follows.createdAt) })
    .from(T.follows)
    .where(and(mine(v), beforeCursor(T.follows.createdAt, FOLLOW_KEY, cursor)))
    .orderBy(desc(T.follows.createdAt), desc(FOLLOW_KEY))
    .limit(limit + 1);
  const page = cut(rows, limit, (r) => ({ ts: r.ts, id: r.key }));

  const personIds = page.items.filter((r) => r.f.targetKind === "person").map((r) => r.f.targetId);
  const agencyIds = page.items.filter((r) => r.f.targetKind === "agency").map((r) => r.f.targetId);
  const [names, agencyRows] = await Promise.all([
    lookupPeople(personIds),
    agencyIds.length
      ? db.select({ id: agencies.id, name: agencies.name, website: agencies.website }).from(agencies).where(inArray(agencies.id, agencyIds))
      : Promise.resolve([]),
  ]);
  const agencyById = new Map(agencyRows.map((a) => [a.id, a]));

  const items: FollowEntry[] = page.items.map(({ f }) => {
    if (f.targetKind === "agency") {
      const a = agencyById.get(f.targetId);
      return {
        kind: "agency",
        id: f.targetId,
        name: a ? agencyDisplayName(a) : f.targetId,
        avatar: null,
        meta: "Агентство",
        createdAt: f.createdAt.getTime(),
      };
    }
    const p = names.get(f.targetId);
    return {
      kind: "person",
      id: f.targetId,
      name: p?.name ?? f.targetId,
      avatar: p?.avatar ?? null,
      meta: p?.meta ?? "",
      createdAt: f.createdAt.getTime(),
    };
  });
  return { items, nextCursor: page.nextCursor };
}

/* ───────────────────────── лента ───────────────────────── */

type RawPost = { id: string; author_slug: string; author_role: string; text: string; ts: string; ms: number };

/**
 * «Свои + подписки»: авторы — сам зритель, люди из подписок и люди подписанных агентств (агенты и ростер).
 * По каждому автору берётся не больше страницы постов ниже курсора (LATERAL по feed_posts_author_idx),
 * потом общий топ — стоимость ограничена числом подписок, а не размером всей ленты.
 */
async function followingPosts(v: Viewer, limit: number, cursor: Cursor | null) {
  const below = cursor ? sql`and (p.created_at, p.id) < (${cursor.ts}::timestamptz, ${cursor.id})` : sql``;
  const rows = (await db.execute(sql`
    with authors as (
      select ${v.slug}::text as slug
      union
      select f.target_id from follows f
        where f.follower_slug = ${v.slug} and f.is_demo = ${v.demo} and f.target_kind = 'person'
      union
      select pe.slug from follows f join people pe on pe.agency_id = f.target_id
        where f.follower_slug = ${v.slug} and f.is_demo = ${v.demo} and f.target_kind = 'agency'
    )
    select fp.id, fp.author_slug, fp.author_role, fp.text, fp.created_at::text as ts,
           (extract(epoch from fp.created_at) * 1000)::float8 as ms
    from authors a
    cross join lateral (
      select p.id, p.author_slug, p.author_role, p.text, p.created_at
      from feed_posts p
      where p.author_slug = a.slug and p.is_demo = ${v.demo} ${below}
      order by p.created_at desc, p.id desc
      limit ${limit + 1}
    ) fp
    order by fp.created_at desc, fp.id desc
    limit ${limit + 1}
  `)) as unknown as RawPost[];
  return rows.map((r) => ({
    id: r.id,
    authorSlug: r.author_slug,
    authorRole: r.author_role,
    text: r.text,
    createdAt: new Date(Math.round(Number(r.ms))),
    ts: r.ts,
  }));
}

async function globalPosts(v: Viewer, limit: number, cursor: Cursor | null) {
  return db
    .select({
      id: T.feedPosts.id,
      authorSlug: T.feedPosts.authorSlug,
      authorRole: T.feedPosts.authorRole,
      text: T.feedPosts.text,
      createdAt: T.feedPosts.createdAt,
      ts: tsText(T.feedPosts.createdAt),
    })
    .from(T.feedPosts)
    .where(and(eq(T.feedPosts.isDemo, v.demo), beforeCursor(T.feedPosts.createdAt, T.feedPosts.id, cursor)))
    .orderBy(desc(T.feedPosts.createdAt), desc(T.feedPosts.id))
    .limit(limit + 1);
}

const activeAuthorsCache = new Map<boolean, { at: number; authors: { slug: string; posts: number }[] }>();

/** Авторы последних постов, самые свежие сверху. */
async function activeAuthors(demo: boolean) {
  const hit = activeAuthorsCache.get(demo);
  if (hit && Date.now() - hit.at < ACTIVE_AUTHORS_TTL_MS) return hit.authors;
  const rows = (await db.execute(sql`
    select author_slug, count(*)::int as posts
    from (
      select author_slug, created_at from feed_posts
      where is_demo = ${demo}
      order by created_at desc
      limit ${ACTIVE_AUTHORS_WINDOW}
    ) recent
    group by author_slug
    order by max(created_at) desc
    limit 40
  `)) as unknown as { author_slug: string; posts: number }[];
  const authors = rows.map((r) => ({ slug: r.author_slug, posts: Number(r.posts) }));
  activeAuthorsCache.set(demo, { at: Date.now(), authors });
  return authors;
}

async function suggestAuthors(v: Viewer) {
  const candidates = (await activeAuthors(v.demo)).filter((a) => a.slug !== v.slug);
  if (!candidates.length) return [];
  const followed = await db
    .select({ id: T.follows.targetId })
    .from(T.follows)
    .where(
      and(
        mine(v),
        eq(T.follows.targetKind, "person"),
        inArray(
          T.follows.targetId,
          candidates.map((c) => c.slug),
        ),
      ),
    );
  const skip = new Set(followed.map((f) => f.id));
  return candidates.filter((c) => !skip.has(c.slug)).slice(0, SUGGESTIONS);
}

function parseMode(raw: string | null): FeedMode | null {
  if (!raw || raw === "auto") return null;
  if (raw === "following" || raw === "global") return raw;
  throw badRequest("mode: following | global");
}

/**
 * Лента. По умолчанию — «свои + подписки»; кто ни на кого не подписан, получает общую ленту.
 * На первой странице — подсказки, на кого подписаться.
 */
export async function listFeed(v: Viewer, params: URLSearchParams): Promise<FeedPage> {
  const limit = parseLimit(params.get("limit"), FEED_PAGE);
  const cursor = decodeCursor(params.get("cursor"));
  const requested = parseMode(params.get("mode"));
  const mode: FeedMode = requested ?? ((await countFollowing(v)) > 0 ? "following" : "global");

  const [rows, suggested] = await Promise.all([
    mode === "following" ? followingPosts(v, limit, cursor) : globalPosts(v, limit, cursor),
    cursor ? Promise.resolve(undefined) : suggestAuthors(v),
  ]);
  const page = cut(rows, limit, (r) => ({ ts: r.ts, id: r.id }));
  const names = await lookupPeople([...page.items.map((r) => r.authorSlug), ...(suggested ?? []).map((s) => s.slug)]);

  const suggestions = suggested
    ?.map((s): (PersonBrief & { posts: number }) | null => {
      const p = names.get(s.slug);
      return p ? { slug: s.slug, name: p.name, avatar: p.avatar, meta: p.meta, posts: s.posts } : null;
    })
    .filter((s): s is PersonBrief & { posts: number } => s !== null);

  return {
    items: page.items.map((r) => toPost(r, names)),
    nextCursor: page.nextCursor,
    mode,
    ...(suggestions ? { suggestions } : {}),
  };
}
