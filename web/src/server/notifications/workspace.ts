import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { NotificationType } from "@/lib/notification-types";
import { KIND_LABEL, STATUS_LABEL, type AppKind, type AppStatus } from "@/lib/workspace";
import { defer } from "@/server/defer";
import type { Viewer } from "@/server/workspace/viewer";
import { lookupPeople } from "@/server/workspace/common";
import { notify, type NotificationInput } from "./service";

const { users, applications, castings, projects, savedItems } = schema;

/** Аккаунты, привязанные к анкетам: person slug → id пользователей. У анкеты без аккаунта уведомлять некого. */
async function accountsFor(slugs: string[]) {
  const wanted = Array.from(new Set(slugs.filter(Boolean)));
  const map = new Map<string, string[]>();
  if (!wanted.length) return map;
  const rows = await db.select({ id: users.id, slug: users.personSlug }).from(users).where(inArray(users.personSlug, wanted));
  for (const row of rows) if (row.slug) map.set(row.slug, [...(map.get(row.slug) ?? []), row.id]);
  return map;
}

function send(v: Viewer, inputs: NotificationInput[]) {
  return Promise.all(inputs.filter((input) => input.userId !== v.userId).map((input) => notify(input)));
}

const ACTOR_STATUS_TEXT: Record<Exclude<AppStatus, "sent">, string> = {
  shortlist: "Вы в шорт-листе",
  invited: "Приглашение на очные пробы",
  declined: "Отклик отклонён",
};

/**
 * Отклик создан (`created`) или сменил статус (`status`, в том числе приглашение). Кому:
 * - новый отклик или предложение агента — владельцу кастинга, схлопывая по кастингу;
 * - статус — актёру и агенту, который его предложил; новое событие по отклику заменяет непрочитанное старое.
 * Действия в демо-режиме никого не уведомляют: демо-персоны совпадают с анкетами настоящих людей.
 */
export function notifyApplication(v: Viewer, applicationId: string, event: "created" | "status") {
  if (v.demo) return;
  defer(async () => {
    const [row] = await db
      .select({
        app: applications,
        casting: { id: castings.id, slug: castings.slug, title: castings.title, ownerSlug: castings.ownerSlug },
      })
      .from(applications)
      .innerJoin(castings, eq(castings.id, applications.castingId))
      .where(eq(applications.id, applicationId))
      .limit(1);
    if (!row || row.app.isDemo) return;
    const { app, casting } = row;
    const status = app.status as AppStatus;
    const [people, accounts] = await Promise.all([
      lookupPeople([app.actorSlug]),
      accountsFor([casting.ownerSlug, app.actorSlug, app.submittedBySlug]),
    ]);
    const actorName = people.get(app.actorSlug)?.name ?? app.actorSlug;
    const data = { applicationId: app.id, castingSlug: casting.slug, status };

    if (event === "created" && app.source !== "casting") {
      const body = app.source === "agent" ? `Агент предложил: ${actorName}` : `${KIND_LABEL[app.kind as AppKind] ?? "Отклик"}: ${actorName}`;
      await send(
        v,
        (accounts.get(casting.ownerSlug) ?? []).map((userId) => ({
          userId,
          type: "application.new",
          title: casting.title,
          body,
          href: `/castings/${casting.slug}/responses`,
          actorUserId: v.userId,
          data,
          group: { key: `app-new:${casting.id}`, mode: "count" },
        })),
      );
      return;
    }

    if (status === "sent") return;
    const type: NotificationType = status === "invited" ? "casting.invite" : "application.status";
    const group = { key: `app:${app.id}`, mode: "replace" } as const;
    const href = `/responses/${app.id}`;
    const note = app.source === "casting" && app.note ? ` · ${app.note}` : "";
    const toActor = (accounts.get(app.actorSlug) ?? []).map((userId) => ({
      userId,
      type,
      title: casting.title,
      body: `${ACTOR_STATUS_TEXT[status]}${note}`,
      href,
      actorUserId: v.userId,
      data,
      group,
    })) satisfies NotificationInput[];
    const toAgent =
      app.submittedBySlug !== app.actorSlug
        ? (accounts.get(app.submittedBySlug) ?? []).map((userId) => ({
            userId,
            type,
            title: actorName,
            body: `${casting.title} · ${STATUS_LABEL[status]}`,
            href,
            actorUserId: v.userId,
            data,
            group,
          }))
        : [];
    await send(v, [...toActor, ...toAgent]);
  });
}

/** Новый кастинг в проекте — тем, кто сохранил проект. */
export function notifyProjectFollowers(v: Viewer, projectId: string, castingSlug: string) {
  if (v.demo) return;
  defer(async () => {
    const [project] = await db
      .select({ slug: projects.slug, title: projects.title, isDemo: projects.isDemo })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    if (!project || project.isDemo) return;
    const [casting] = await db.select({ title: castings.title }).from(castings).where(eq(castings.slug, castingSlug)).limit(1);
    const savers = await db
      .select({ slug: savedItems.ownerSlug })
      .from(savedItems)
      .where(eq(savedItems.key, `project:${project.slug}`));
    const accounts = await accountsFor(savers.map((s) => s.slug));
    const userIds = Array.from(new Set(Array.from(accounts.values()).flat()));
    await send(
      v,
      userIds.map((userId) => ({
        userId,
        type: "project.update",
        title: project.title,
        body: `Открыт кастинг: ${casting?.title ?? "новая роль"}`,
        href: `/castings/${castingSlug}`,
        actorUserId: v.userId,
        data: { castingSlug },
      })),
    );
  });
}
