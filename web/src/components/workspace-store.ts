"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { Casting, Project } from "@/lib/productions";
import type { RoleId } from "@/lib/roles";
import type {
  AppStatus,
  Application,
  ApplicationDetail,
  ApplicationPage,
  CastingDetail,
  CastingPage,
  FeedMode,
  FeedPage,
  FeedPost,
  FollowKind,
  FollowStatus,
  PersonBrief,
  ProjectDetail,
  ProjectPage,
} from "@/lib/workspace";

/**
 * Клиентский кэш каталога: кастинги, проекты, отклики и посты, загруженные постранично.
 * Сущности хранятся нормализованно (по slug / id), списки — как упорядоченные ключи + курсор следующей страницы.
 * Мутации из useWorkspace правят сущности на месте и «инвалидируют» тему, чтобы списки перечитали первую страницу.
 */

const VIEW_AS = "x-kadr-as";
/** Повторно открытый список с одной страницей тихо перечитывается, если ему больше этого. */
const LIST_TTL_MS = 30_000;
const DETAIL_TTL_MS = 30_000;

export type Topic = "castings" | "projects" | "applications" | "feed";

type PageLike = { nextCursor: string | null; total?: number };
type Patch = { castings?: Casting[]; projects?: Project[]; applications?: Application[]; posts?: FeedPost[] };
type Absorbed = { keys: string[]; patch: Patch; meta?: Record<string, unknown> };
type Absorb<P> = (page: P) => Absorbed;

type ListEntry = {
  keys: string[];
  nextCursor: string | null;
  total?: number;
  version: number;
  at: number;
  pages: number;
  loadingMore?: boolean;
  error?: string;
  meta?: Record<string, unknown>;
};

type DetailEntry = { version: string; at: number; status: "ok" | "missing" | "error"; error?: string };

export type EntitySnapshot = {
  /** Чьими глазами загружено (user:role); null — не вошли или ещё не готовы. */
  view: string | null;
  castings: Record<string, Casting>;
  projects: Record<string, Project>;
  applications: Record<string, Application>;
  posts: Record<string, FeedPost>;
  follows: Record<string, FollowStatus>;
  lists: Record<string, ListEntry>;
  details: Record<string, DetailEntry>;
  versions: Record<Topic, number>;
};

function initial(view: string | null): EntitySnapshot {
  return {
    view,
    castings: {},
    projects: {},
    applications: {},
    posts: {},
    follows: {},
    lists: {},
    details: {},
    versions: { castings: 0, projects: 0, applications: 0, feed: 0 },
  };
}

const SERVER_SNAPSHOT = initial(null);
let snapshot = SERVER_SNAPSHOT;
let asRole: RoleId = "actor";
const listeners = new Set<() => void>();
const inflight = new Map<string, string>();

function commit(next: EntitySnapshot) {
  if (next === snapshot) return;
  snapshot = next;
  listeners.forEach((l) => l());
}

function putAll<T>(map: Record<string, T>, list: T[] | undefined, keyOf: (item: T) => string) {
  if (!list?.length) return map;
  const next = { ...map };
  for (const item of list) next[keyOf(item)] = item;
  return next;
}

function absorb(s: EntitySnapshot, patch: Patch): EntitySnapshot {
  if (!patch.castings?.length && !patch.projects?.length && !patch.applications?.length && !patch.posts?.length) return s;
  return {
    ...s,
    castings: putAll(s.castings, patch.castings, (c) => c.slug),
    projects: putAll(s.projects, patch.projects, (p) => p.slug),
    applications: putAll(s.applications, patch.applications, (a) => a.id),
    posts: putAll(s.posts, patch.posts, (p) => p.id),
  };
}

function errorText(err: unknown) {
  return err instanceof ApiError ? err.message : "Не удалось загрузить данные";
}

function request<T>(method: "GET" | "PUT", url: string, body?: unknown) {
  return apiFetch<T>(method, url, body, { [VIEW_AS]: asRole });
}

export const entities = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  get: () => snapshot,
  /** Другая личность (вход, выход, смена роли): всё загруженное выбрасываем. */
  reset(view: string | null, role: RoleId) {
    inflight.clear();
    asRole = role;
    commit(initial(view));
  },
  put(patch: Patch) {
    commit(absorb(snapshot, patch));
  },
  /** Состав списков темы изменился (создание, архив, отклик): они перечитают первую страницу. */
  invalidate(...topics: Topic[]) {
    const versions = { ...snapshot.versions };
    for (const t of topics) versions[t] += 1;
    commit({ ...snapshot, versions });
  },
};

export function patchCasting(slug: string, fn: (c: Casting) => Casting) {
  const c = snapshot.castings[slug];
  if (c) commit({ ...snapshot, castings: { ...snapshot.castings, [slug]: fn(c) } });
}

export function patchProject(slug: string, fn: (p: Project) => Project) {
  const p = snapshot.projects[slug];
  if (p) commit({ ...snapshot, projects: { ...snapshot.projects, [slug]: fn(p) } });
}

export function patchApplication(id: string, fn: (a: Application) => Application) {
  const a = snapshot.applications[id];
  if (a) commit({ ...snapshot, applications: { ...snapshot.applications, [id]: fn(a) } });
}

export function dropCasting(slug: string) {
  if (!snapshot.castings[slug]) return;
  const castings = { ...snapshot.castings };
  delete castings[slug];
  commit({ ...snapshot, castings });
}

/** Проект вместе с его кастингами (архив проекта уносит и их). */
export function dropProject(slug: string) {
  const castings = Object.fromEntries(Object.entries(snapshot.castings).filter(([, c]) => c.projectSlug !== slug));
  const projects = { ...snapshot.projects };
  delete projects[slug];
  commit({ ...snapshot, projects, castings });
}

export function dropApplication(id: string) {
  if (!snapshot.applications[id]) return;
  const applications = { ...snapshot.applications };
  delete applications[id];
  commit({ ...snapshot, applications });
}

export function useEntities() {
  return useSyncExternalStore(entities.subscribe, entities.get, () => SERVER_SNAPSHOT);
}

/* ───────────────────────── загрузка ───────────────────────── */

function loadList<P extends PageLike>(url: string, version: number, absorbPage: Absorb<P>, force = false) {
  const view = snapshot.view;
  const entry = snapshot.lists[url];
  const fresh = entry && entry.version === version && !entry.error && (entry.pages > 1 || Date.now() - entry.at < LIST_TTL_MS);
  if (!force && fresh) return;
  const slot = `list:${url}`;
  const token = String(version);
  if (inflight.get(slot) === token) return;
  inflight.set(slot, token);
  request<P>("GET", url)
    .then((page) => {
      const cur = snapshot.lists[url];
      if (snapshot.view !== view || (cur && cur.version > version)) return;
      const out = absorbPage(page);
      const next = absorb(snapshot, out.patch);
      commit({
        ...next,
        lists: {
          ...next.lists,
          [url]: { keys: out.keys, nextCursor: page.nextCursor, total: page.total, version, at: Date.now(), pages: 1, meta: out.meta },
        },
      });
    })
    .catch((err: unknown) => {
      const cur = snapshot.lists[url];
      if (snapshot.view !== view || (cur && cur.version > version)) return;
      commit({
        ...snapshot,
        lists: {
          ...snapshot.lists,
          [url]: {
            keys: cur?.keys ?? [],
            nextCursor: cur?.nextCursor ?? null,
            total: cur?.total,
            version,
            at: Date.now(),
            pages: cur?.pages ?? 1,
            meta: cur?.meta,
            error: errorText(err),
          },
        },
      });
    })
    .finally(() => {
      if (inflight.get(slot) === token) inflight.delete(slot);
    });
}

function loadMore<P extends PageLike>(url: string, absorbPage: Absorb<P>) {
  const entry = snapshot.lists[url];
  if (!entry?.nextCursor || entry.loadingMore) return;
  const view = snapshot.view;
  const { version, nextCursor } = entry;
  commit({ ...snapshot, lists: { ...snapshot.lists, [url]: { ...entry, loadingMore: true, error: undefined } } });
  const sep = url.includes("?") ? "&" : "?";
  request<P>("GET", `${url}${sep}cursor=${encodeURIComponent(nextCursor)}`)
    .then((page) => {
      const cur = snapshot.lists[url];
      if (snapshot.view !== view || !cur || cur.version !== version || cur.nextCursor !== nextCursor) return;
      const out = absorbPage(page);
      const seen = new Set(cur.keys);
      const next = absorb(snapshot, out.patch);
      commit({
        ...next,
        lists: {
          ...next.lists,
          [url]: {
            ...cur,
            keys: [...cur.keys, ...out.keys.filter((k) => !seen.has(k))],
            nextCursor: page.nextCursor,
            pages: cur.pages + 1,
            loadingMore: false,
          },
        },
      });
    })
    .catch((err: unknown) => {
      const cur = snapshot.lists[url];
      if (snapshot.view !== view || !cur) return;
      commit({ ...snapshot, lists: { ...snapshot.lists, [url]: { ...cur, loadingMore: false, error: errorText(err) } } });
    });
}

function loadDetail<R>(key: string, url: string, version: string, absorbRes: (res: R) => Patch, force = false) {
  const view = snapshot.view;
  const entry = snapshot.details[key];
  const fresh = entry && entry.version === version && entry.status !== "error" && Date.now() - entry.at < DETAIL_TTL_MS;
  if (!force && fresh) return;
  const slot = `detail:${key}`;
  if (inflight.get(slot) === version) return;
  inflight.set(slot, version);
  request<R>("GET", url)
    .then((res) => {
      if (snapshot.view !== view) return;
      const next = absorb(snapshot, absorbRes(res));
      commit({ ...next, details: { ...next.details, [key]: { version, at: Date.now(), status: "ok" } } });
    })
    .catch((err: unknown) => {
      if (snapshot.view !== view) return;
      const missing = err instanceof ApiError && (err.status === 404 || err.status === 400);
      commit({
        ...snapshot,
        details: {
          ...snapshot.details,
          [key]: { version, at: Date.now(), status: missing ? "missing" : "error", error: missing ? undefined : errorText(err) },
        },
      });
    })
    .finally(() => {
      if (inflight.get(slot) === version) inflight.delete(slot);
    });
}

/* ───────────────────────── списки ───────────────────────── */

type Params = Record<string, string | number | boolean | null | undefined>;

function listUrl(path: string, params: Params) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "" || v === false) continue;
    qs.set(k, v === true ? "1" : String(v));
  }
  qs.sort();
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

export type ListState<T> = {
  items: T[];
  /** Сколько всего под фильтром (приходит с первой страницей). */
  total: number | undefined;
  /** Первая страница ещё не пришла или перечитывается после изменений (старые строки остаются на экране). */
  loading: boolean;
  /** Ничего ещё не показано: первая загрузка. */
  initial: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  loadMore: () => void;
  retry: () => void;
};

function useList<P extends PageLike, T>(
  topic: Topic,
  url: string,
  enabled: boolean,
  absorbPage: Absorb<P>,
  read: (s: EntitySnapshot, key: string) => T | undefined,
): ListState<T> & { meta?: Record<string, unknown> } {
  const s = useEntities();
  const view = s.view;
  const version = s.versions[topic];
  const on = enabled && view !== null;
  useEffect(() => {
    if (on) loadList(url, version, absorbPage);
  }, [on, view, url, version, absorbPage]);

  const entry = s.lists[url];
  const items = useMemo(
    () => (entry?.keys ?? []).map((k) => read(s, k)).filter((x): x is T => x !== undefined),
    [entry?.keys, s, read],
  );
  const more = useCallback(() => loadMore(url, absorbPage), [url, absorbPage]);
  // Упала догрузка — повторяем её; упала первая страница — перечитываем список.
  const retry = useCallback(() => {
    if (entry?.version === version && entry.nextCursor && entry.keys.length) loadMore(url, absorbPage);
    else loadList(url, version, absorbPage, true);
  }, [entry, url, version, absorbPage]);

  const current = entry?.version === version;
  return {
    items,
    total: entry?.total,
    loading: on && (!entry || !current),
    initial: on && !entry,
    loadingMore: Boolean(entry?.loadingMore),
    hasMore: Boolean(current && entry?.nextCursor),
    error: entry?.error ?? null,
    loadMore: more,
    retry,
    meta: entry?.meta,
  };
}

const readCasting = (s: EntitySnapshot, k: string) => s.castings[k];
const readProject = (s: EntitySnapshot, k: string) => s.projects[k];
const readApplication = (s: EntitySnapshot, k: string) => s.applications[k];
const readPost = (s: EntitySnapshot, k: string) => s.posts[k];

const absorbCastings: Absorb<CastingPage> = (page) => ({
  keys: page.items.map((c) => c.slug),
  patch: { castings: page.items, projects: page.projects },
});

const absorbProjects: Absorb<ProjectPage> = (page) => ({
  keys: page.items.map((p) => p.slug),
  patch: { projects: page.items, castings: page.castings },
});

const absorbApplications: Absorb<ApplicationPage> = (page) => ({
  keys: page.items.map((a) => a.id),
  patch: { applications: page.items, castings: page.castings, projects: page.projects },
});

const absorbFeed: Absorb<FeedPage> = (page) => ({
  keys: page.items.map((p) => p.id),
  patch: { posts: page.items },
  meta: { mode: page.mode, suggestions: page.suggestions ?? [] },
});

export type CastingListParams = {
  q?: string;
  /** "me" — свои кастинги. */
  owner?: string;
  project?: string;
  role?: string;
  city?: string;
  urgent?: boolean;
  format?: string;
  platform?: string;
  open?: boolean;
  limit?: number;
};

export type ProjectListParams = {
  q?: string;
  owner?: string;
  format?: string;
  status?: string;
  city?: string;
  platform?: string;
  open?: boolean;
  limit?: number;
};

export type ApplicationListParams = {
  casting?: string;
  status?: AppStatus;
  source?: Application["source"];
  limit?: number;
};

type ListOpts = { enabled?: boolean };

export function useCastingList(params: CastingListParams, opts?: ListOpts) {
  return useList("castings", listUrl("/api/workspace/castings", params), opts?.enabled ?? true, absorbCastings, readCasting);
}

export function useProjectList(params: ProjectListParams, opts?: ListOpts) {
  return useList("projects", listUrl("/api/workspace/projects", params), opts?.enabled ?? true, absorbProjects, readProject);
}

/** «Мои отклики» по роли зрителя (сервер сам ограничивает выдачу). */
export function useApplicationList(params: ApplicationListParams, opts?: ListOpts) {
  return useList(
    "applications",
    listUrl("/api/workspace/applications", params),
    opts?.enabled ?? true,
    absorbApplications,
    readApplication,
  );
}

export type FeedSuggestion = PersonBrief & { posts: number };

export function useFeed(mode: FeedMode | "auto", opts?: ListOpts & { limit?: number }) {
  const list = useList(
    "feed",
    listUrl("/api/workspace/feed", { mode: mode === "auto" ? undefined : mode, limit: opts?.limit }),
    opts?.enabled ?? true,
    absorbFeed,
    readPost,
  );
  return {
    ...list,
    mode: list.meta?.mode as FeedMode | undefined,
    suggestions: (list.meta?.suggestions as FeedSuggestion[] | undefined) ?? [],
  };
}

/* ───────────────────────── карточки ───────────────────────── */

export type DetailStatus = "loading" | "ready" | "missing" | "error";

function detailStatus(hasData: boolean, on: boolean, entry: DetailEntry | undefined): DetailStatus {
  if (hasData) return "ready";
  if (!on || !entry) return "loading";
  return entry.status === "error" ? "error" : entry.status === "missing" ? "missing" : "loading";
}

const absorbCastingDetail = (res: CastingDetail): Patch => ({
  castings: [res.casting],
  projects: res.project ? [res.project] : [],
  applications: res.applications,
});

const absorbProjectDetail = (res: ProjectDetail): Patch => ({ projects: [res.project], castings: res.castings });

const absorbApplicationDetail = (res: ApplicationDetail): Patch => ({
  applications: [res.application],
  castings: [res.casting],
  projects: res.project ? [res.project] : [],
});

/** Кастинг (и его проект) из кэша, с дозагрузкой карточки с сервера — владельцу вместе с последними откликами. */
export function useCastingDetail(slug: string | null) {
  const s = useEntities();
  const on = Boolean(slug) && s.view !== null;
  const version = `${s.versions.castings}:${s.versions.applications}`;
  useEffect(() => {
    if (on && slug) loadDetail(`casting:${slug}`, `/api/workspace/castings/${encodeURIComponent(slug)}`, version, absorbCastingDetail);
  }, [on, s.view, slug, version]);
  const entry = slug ? s.details[`casting:${slug}`] : undefined;
  const casting = slug && entry?.status !== "missing" ? (s.castings[slug] ?? null) : null;
  return {
    casting,
    project: casting ? (s.projects[casting.projectSlug] ?? null) : null,
    status: detailStatus(Boolean(casting), on, entry),
  };
}

export function useProjectDetail(slug: string | null) {
  const s = useEntities();
  const on = Boolean(slug) && s.view !== null;
  const version = `${s.versions.castings}:${s.versions.projects}`;
  useEffect(() => {
    if (on && slug) loadDetail(`project:${slug}`, `/api/workspace/projects/${encodeURIComponent(slug)}`, version, absorbProjectDetail);
  }, [on, s.view, slug, version]);
  const entry = slug ? s.details[`project:${slug}`] : undefined;
  const project = slug && entry?.status !== "missing" ? (s.projects[slug] ?? null) : null;
  return { project, status: detailStatus(Boolean(project), on, entry) };
}

export function useApplicationDetail(id: string | null) {
  const s = useEntities();
  const on = Boolean(id) && s.view !== null;
  const version = String(s.versions.applications);
  useEffect(() => {
    if (on && id) loadDetail(`application:${id}`, `/api/workspace/applications/${encodeURIComponent(id)}`, version, absorbApplicationDetail);
  }, [on, s.view, id, version]);
  const entry = id ? s.details[`application:${id}`] : undefined;
  const application = id && entry?.status !== "missing" ? (s.applications[id] ?? null) : null;
  return { application, status: detailStatus(Boolean(application), on, entry) };
}

/* ───────────────────────── подписки ───────────────────────── */

const followKey = (kind: FollowKind, id: string) => `${kind}:${id}`;

function putFollow(status: FollowStatus) {
  commit({ ...snapshot, follows: { ...snapshot.follows, [followKey(status.kind, status.id)]: status } });
}

function loadFollow(kind: FollowKind, id: string) {
  const view = snapshot.view;
  const slot = `follow:${followKey(kind, id)}`;
  if (inflight.has(slot)) return;
  inflight.set(slot, "1");
  request<FollowStatus>("GET", `/api/workspace/follows?kind=${kind}&id=${encodeURIComponent(id)}`)
    .then((status) => {
      if (snapshot.view === view) putFollow(status);
    })
    .catch(() => {
      /* кнопка просто останется в нейтральном состоянии */
    })
    .finally(() => inflight.delete(slot));
}

/** Подписка на человека или агентство: статус, счётчики и переключатель (оптимистично, с откатом). */
export function useFollow(kind: FollowKind, id: string | null, opts?: { enabled?: boolean; onError?: (message: string) => void; onChange?: () => void }) {
  const s = useEntities();
  const on = (opts?.enabled ?? true) && Boolean(id) && s.view !== null;
  const status = id ? s.follows[followKey(kind, id)] : undefined;
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (on && id && !snapshot.follows[followKey(kind, id)]) loadFollow(kind, id);
  }, [on, s.view, kind, id]);

  const { onError, onChange } = opts ?? {};
  const toggle = useCallback(async () => {
    if (!id || busy) return;
    const before = snapshot.follows[followKey(kind, id)] ?? { kind, id, following: false, followers: 0, follows: 0 };
    const next = !before.following;
    setBusy(true);
    putFollow({ ...before, following: next, followers: Math.max(0, before.followers + (next ? 1 : -1)) });
    try {
      putFollow(await request<FollowStatus>("PUT", "/api/workspace/follows", { kind, id, on: next }));
      entities.invalidate("feed");
      onChange?.();
    } catch (err) {
      putFollow(before);
      onError?.(errorText(err));
    } finally {
      setBusy(false);
    }
  }, [busy, id, kind, onChange, onError]);

  return { status, loaded: Boolean(status), busy, toggle };
}

/* ───────────────────────── мелочи ───────────────────────── */

/** Значение, которое меняется не чаще, чем раз в `ms` (поиск по мере набора). */
export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}
