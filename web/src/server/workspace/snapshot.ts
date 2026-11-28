import { and, count, desc, eq, gte, inArray, isNull, ne, or, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { todayMsk } from "@/lib/deadline";
import type {
  ActorPulse,
  Availability,
  ShortlistPerson,
  WorkspaceCounts,
  WorkspaceSession,
  WorkspaceSettings,
} from "@/lib/workspace";
import { seedThreads } from "@/server/demo-seed/workspace-data";
import { T, visibleCasting, visibleProject } from "./common";
import { applicationScope, castingsWithProjects, hydrate, projectRowsBySlug } from "./lists";
import { rowToApplication, rowToLayout, rowToPin } from "./mappers";
import { countFollowers, countFollowing } from "./social";
import type { Viewer } from "./viewer";

/**
 * Снимок «моего» пространства ограничен по размеру при любом объёме каталога: каталог, отклики и лента
 * грузятся постранично отдельными запросами (lists.ts, social.ts).
 */
const SAVED_CAP = 500;
const SHORTLIST_CAP = 200;
const PULSES_CAP = 50;
const ACTIVITY_CAP = 24;
const PICKS_CAP = 12;
/** Проекты из избранного, по которым колокольчик показывает новые кастинги. */
const SAVED_PROJECTS_CAP = 20;
const SAVED_PROJECT_CASTINGS_CAP = 40;
/** Общий счётчик открытых кастингов одинаков для всех — пересчитываем не чаще раза в полминуты на инстанс. */
const OPEN_COUNT_TTL_MS = 30_000;

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  notifyEmail: true,
  notifyPush: false,
  plan: "pro",
  rehearsalsUsed: 0,
  rehearsalsMonth: "",
};

const openCountCache = new Map<string, { at: number; n: number }>();

function openCastingCondition(v: Viewer, today: string) {
  return and(
    visibleCasting(v),
    eq(T.castings.status, "open"),
    or(isNull(T.castings.deadlineOn), gte(T.castings.deadlineOn, today)),
  );
}

async function openCastingsCount(v: Viewer) {
  const today = todayMsk();
  const key = `${v.demo}:${today}`;
  const hit = openCountCache.get(key);
  if (hit && Date.now() - hit.at < OPEN_COUNT_TTL_MS) return hit.n;
  const [row] = await db.select({ n: count() }).from(T.castings).where(openCastingCondition(v, today));
  const n = row?.n ?? 0;
  openCountCache.set(key, { at: Date.now(), n });
  return n;
}

async function countApplications(v: Viewer, extra?: SQL) {
  const [row] = await db
    .select({ n: count() })
    .from(T.applications)
    .innerJoin(T.castings, eq(T.castings.id, T.applications.castingId))
    .where(and(eq(T.applications.isDemo, v.demo), visibleCasting(v), applicationScope(v), extra));
  return row?.n ?? 0;
}

async function sessionCounts(v: Viewer): Promise<WorkspaceCounts> {
  const cd = v.role === "casting";
  const zero = Promise.resolve(0);
  const [openCastings, myProjects, myCastings, myApplications, invited, incoming, shortlisted, myPosts, following, followers] =
    await Promise.all([
      openCastingsCount(v),
      cd
        ? db
            .select({ n: count() })
            .from(T.projects)
            .where(and(eq(T.projects.ownerSlug, v.slug), visibleProject(v)))
            .then((r) => r[0]?.n ?? 0)
        : zero,
      cd
        ? db
            .select({ n: count() })
            .from(T.castings)
            .where(and(eq(T.castings.ownerSlug, v.slug), visibleCasting(v)))
            .then((r) => r[0]?.n ?? 0)
        : zero,
      countApplications(v),
      v.role === "actor" ? countApplications(v, eq(T.applications.status, "invited")) : zero,
      cd ? countApplications(v, ne(T.applications.source, "casting")) : zero,
      cd ? countApplications(v, eq(T.applications.status, "shortlist")) : zero,
      db
        .select({ n: count() })
        .from(T.feedPosts)
        .where(and(eq(T.feedPosts.authorSlug, v.slug), eq(T.feedPosts.isDemo, v.demo)))
        .then((r) => r[0]?.n ?? 0),
      countFollowing(v),
      countFollowers(v.demo, "person", v.slug),
    ]);
  return { openCastings, myProjects, myCastings, myApplications, invited, incoming, shortlisted, myPosts, following, followers };
}

export async function buildSession(v: Viewer): Promise<WorkspaceSession> {
  const today = todayMsk();
  const [pinRows, layoutRows, shortlistRows, pulseRows, ownPulseRows, savedRows, settingsRows, patchRows, counts, activityRows, pickRows] =
    await Promise.all([
      db
        .select({ pin: T.castingPins, projectSlug: T.projects.slug })
        .from(T.castingPins)
        .innerJoin(T.projects, eq(T.projects.id, T.castingPins.projectId))
        .where(and(eq(T.castingPins.ownerSlug, v.slug), visibleProject(v))),
      db
        .select({ layout: T.roleLayouts, projectSlug: T.projects.slug, castingSlug: T.castings.slug })
        .from(T.roleLayouts)
        .innerJoin(T.projects, eq(T.projects.id, T.roleLayouts.projectId))
        .innerJoin(T.castings, eq(T.castings.id, T.roleLayouts.castingId))
        .where(and(eq(T.projects.ownerSlug, v.slug), visibleProject(v), isNull(T.castings.archivedAt))),
      db
        .select()
        .from(T.personShortlist)
        .where(eq(T.personShortlist.ownerSlug, v.slug))
        .orderBy(desc(T.personShortlist.createdAt))
        .limit(SHORTLIST_CAP),
      db
        .select()
        .from(T.actorPulses)
        .where(eq(T.actorPulses.isDemo, v.demo))
        .orderBy(desc(T.actorPulses.updatedAt))
        .limit(PULSES_CAP),
      db
        .select()
        .from(T.actorPulses)
        .where(and(eq(T.actorPulses.personSlug, v.slug), eq(T.actorPulses.isDemo, v.demo)))
        .limit(1),
      db
        .select()
        .from(T.savedItems)
        .where(eq(T.savedItems.ownerSlug, v.slug))
        .orderBy(desc(T.savedItems.createdAt))
        .limit(SAVED_CAP),
      db.select().from(T.userSettings).where(eq(T.userSettings.ownerSlug, v.slug)).limit(1),
      // Оверлей правок профиля нужен только демо-персонам; у реальных профиль и так читается из people.
      v.demo ? db.select().from(T.profilePatches) : Promise.resolve([] as (typeof T.profilePatches.$inferSelect)[]),
      sessionCounts(v),
      db
        .select({ a: T.applications, castingSlug: T.castings.slug })
        .from(T.applications)
        .innerJoin(T.castings, eq(T.castings.id, T.applications.castingId))
        .where(and(eq(T.applications.isDemo, v.demo), visibleCasting(v), applicationScope(v)))
        .orderBy(desc(T.applications.updatedAt), desc(T.applications.id))
        .limit(ACTIVITY_CAP),
      // Подборка ассистента нужна только актёру: срочные и свежие открытые роли.
      v.role === "actor"
        ? db
            .select({ id: T.castings.id, slug: T.castings.slug })
            .from(T.castings)
            .innerJoin(T.projects, eq(T.projects.id, T.castings.projectId))
            .where(and(openCastingCondition(v, today), isNull(T.projects.archivedAt)))
            .orderBy(desc(T.castings.urgent), desc(T.castings.createdAt), desc(T.castings.id))
            .limit(PICKS_CAP)
        : Promise.resolve([] as { id: string; slug: string }[]),
    ]);

  const savedProjectSlugs = savedRows
    .map((r) => r.key)
    .filter((k) => k.startsWith("project:"))
    .map((k) => k.slice("project:".length))
    .slice(0, SAVED_PROJECTS_CAP);
  const savedProjectRows = await projectRowsBySlug(v, savedProjectSlugs);
  const savedProjectCastings = savedProjectRows.length
    ? await db
        .select({ id: T.castings.id })
        .from(T.castings)
        .where(and(inArray(T.castings.projectId, savedProjectRows.map((p) => p.id)), visibleCasting(v)))
        .orderBy(desc(T.castings.createdAt))
        .limit(SAVED_PROJECT_CASTINGS_CAP)
    : [];

  const { castingRefs, projectRows } = await castingsWithProjects(v, [
    ...activityRows.map((r) => r.a.castingId),
    ...pickRows.map((r) => r.id),
    ...savedProjectCastings.map((r) => r.id),
  ]);
  const projectsById = new Map([...projectRows, ...savedProjectRows].map((p) => [p.id, p]));

  const pulses = ownPulseRows[0] && !pulseRows.some((p) => p.personSlug === v.slug) ? [ownPulseRows[0], ...pulseRows] : pulseRows;
  const out = await hydrate(castingRefs, [...projectsById.values()], [
    ...activityRows.map((r) => r.a.actorSlug),
    ...pinRows.map((r) => r.pin.actorSlug),
    ...shortlistRows.map((s) => s.personSlug),
    ...pulses.map((p) => p.personSlug),
  ]);
  const people = out.people;

  const shortlist: ShortlistPerson[] = shortlistRows.map((r) => {
    const p = people.get(r.personSlug);
    return { slug: r.personSlug, name: p?.name ?? r.personSlug, photo: p?.avatar ?? "", meta: p?.meta };
  });

  const pulseList: ActorPulse[] = pulses.map((r) => {
    const a = people.get(r.personSlug);
    return {
      id: `pulse-${r.personSlug}`,
      personSlug: r.personSlug,
      name: a?.name ?? "Участник",
      avatar: a?.avatar ?? "",
      text: r.text,
      availability: r.availability as Availability,
      updatedAt: r.updatedAt.getTime(),
    };
  });

  const s = settingsRows[0];
  const settings: WorkspaceSettings = s
    ? {
        notifyEmail: s.notifyEmail,
        notifyPush: s.notifyPush,
        plan: s.plan as WorkspaceSettings["plan"],
        rehearsalsUsed: s.rehearsalsUsed,
        rehearsalsMonth: s.rehearsalsMonth,
      }
    : DEFAULT_SETTINGS;

  return {
    me: { slug: v.slug, role: v.role, demo: v.demo },
    inboxSeenAt: s?.inboxSeenAt?.getTime() ?? 0,
    settings,
    saved: savedRows.map((r) => r.key),
    shortlist,
    pulses: pulseList,
    profilePatches: Object.fromEntries(patchRows.map((r) => [r.personSlug, r.patch])),
    boards: pinRows.map((r) => rowToPin(r.pin, r.projectSlug, people.get(r.pin.actorSlug))),
    roleLayout: layoutRows.map((r) => rowToLayout(r.layout, r.projectSlug, r.castingSlug)),
    // Демо-переписка эфемерна (живёт только в памяти вкладки); настоящий чат — /api/chat.
    threads: v.demo ? seedThreads() : [],
    counts,
    activity: activityRows.map((r) => rowToApplication(r.a, r.castingSlug, people.get(r.a.actorSlug))),
    picks: pickRows.map((r) => r.slug),
    castings: out.castings,
    projects: out.projects,
  };
}
