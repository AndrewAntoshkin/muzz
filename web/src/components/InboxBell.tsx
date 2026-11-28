"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { assistantDigest } from "@/lib/assistant";
import { collectInbox, relTime, type InboxEvent } from "@/lib/inbox";
import { NOTIFICATION_TYPES, notificationLabel, type NotificationDto } from "@/lib/notification-types";
import { canUseAssistant, openPlanModal, parsePlan } from "@/lib/plans";
import { profileSlug, withRole } from "@/lib/roles";
import { DropdownMenu } from "./DropdownMenu";
import { IconBell } from "./icons";
import { useAuth } from "./AuthProvider";
import { useNotifications, useRealtimeSnapshot } from "./RealtimeProvider";
import { useWorkspace } from "./useWorkspace";

type InboxRow = Omit<InboxEvent, "kind"> & { kind: string; unread?: boolean };

type Inbox = {
  role: ReturnType<typeof useAuth>["role"];
  plan: ReturnType<typeof parsePlan>;
  rows: InboxRow[];
  highlight: Set<string>;
  unreadN: number;
  markSeen: () => void;
  /** Можно отмечать прочитанным. */
  ready: boolean;
  /** Лента ещё грузится — вместо пустого состояния показываем загрузку. */
  loading?: boolean;
  onRead?: (row: InboxRow) => void;
  footer?: ReactNode;
  status?: string;
};

/** Демо: лента собирается на клиенте из снимка рабочего пространства, «прочитано» — одна отметка времени. */
function useDemoInbox(): Inbox {
  const { role, cfg } = useAuth();
  const { state, settings, ready, inboxSeenAt, markInboxSeen } = useWorkspace();
  const [highlight, setHighlight] = useState<Set<string>>(() => new Set());
  const meSlug = profileSlug(cfg);
  const plan = parsePlan(settings.plan);

  const events = useMemo(() => collectInbox(state, role, meSlug, plan), [state, role, meSlug, plan]);
  // «Прочитано» хранится на сервере как отметка времени, поэтому одинаково на всех устройствах.
  const unreadN = ready ? events.filter((e) => e.createdAt > inboxSeenAt).length : 0;

  const markSeen = useCallback(() => {
    if (!ready) return;
    setHighlight(new Set(events.filter((e) => e.createdAt > inboxSeenAt).map((e) => e.id)));
    if (unreadN > 0) void markInboxSeen();
  }, [events, inboxSeenAt, markInboxSeen, ready, unreadN]);

  return { role, plan, rows: events, highlight, unreadN, markSeen, ready };
}

function toRow(n: NotificationDto): InboxRow {
  return {
    id: n.id,
    kind: NOTIFICATION_TYPES[n.type]?.kind ?? "system",
    kindLabel: notificationLabel(n),
    title: n.title,
    text: n.body,
    href: n.href || "/",
    createdAt: n.createdAt,
    unread: n.readAt === null,
  };
}

const DELAYED_STATUS = new Set(["degraded", "polling", "offline"]);

/**
 * Настоящий аккаунт: лента из таблицы notifications (пагинация, прочтение по строкам), сверху — дневная подборка
 * ассистента. Открыть колокольчик = прочитать всё, что в нём уже было; пришедшее при открытом списке подсвечено.
 */
function useServerInbox(): Inbox {
  const { role, cfg } = useAuth();
  const { state: workspace, settings, ready: workspaceReady, inboxSeenAt, markInboxSeen } = useWorkspace();
  const { state, store } = useNotifications();
  const snapshot = useRealtimeSnapshot();
  const [highlight, setHighlight] = useState<Set<string>>(() => new Set());
  const meSlug = profileSlug(cfg);
  const plan = parsePlan(settings.plan);

  const digest = useMemo(
    () => (workspaceReady ? assistantDigest(workspace, role, meSlug, plan) : null),
    [workspace, workspaceReady, role, meSlug, plan],
  );
  const digestUnread = Boolean(digest && digest.createdAt > inboxSeenAt);
  const serverUnread = snapshot?.counters?.notifications ?? 0;
  const unreadN = serverUnread + (digestUnread ? 1 : 0);

  const rows = useMemo<InboxRow[]>(() => [...(digest ? [digest] : []), ...state.items.map(toRow)], [digest, state.items]);

  const markSeen = useCallback(() => {
    if (!store) return;
    void store.load().then(() => {
      const items = store.getState().items;
      const unread = items.filter((n) => n.readAt === null).map((n) => n.id);
      setHighlight(new Set(digestUnread && digest ? [digest.id, ...unread] : unread));
      if (items.length && (unread.length || serverUnread > 0)) void store.markRead({ upTo: items[0].createdAt });
    });
    if (digestUnread) void markInboxSeen();
  }, [store, digest, digestUnread, serverUnread, markInboxSeen]);

  const onRead = useCallback(
    (row: InboxRow) => {
      if (row.unread) void store?.markRead({ ids: [row.id] });
    },
    [store],
  );

  const footer =
    state.status === "error" ? (
      <button type="button" className="ss-head__inbox-more" onClick={() => void store?.load(true)}>
        Не удалось загрузить. Повторить
      </button>
    ) : state.nextCursor ? (
      <button type="button" className="ss-head__inbox-more" disabled={state.loadingMore} onClick={() => void store?.loadMore()}>
        {state.loadingMore ? "Загружаем…" : "Показать ещё"}
      </button>
    ) : null;

  return {
    role,
    plan,
    rows,
    highlight,
    unreadN,
    markSeen,
    ready: Boolean(store),
    loading: state.status === "idle" || state.status === "loading",
    onRead,
    footer,
    status: snapshot && DELAYED_STATUS.has(snapshot.status) ? "обновления с задержкой" : undefined,
  };
}

function InboxItems({
  inbox,
  onNavigate,
  asMenu,
}: {
  inbox: Inbox;
  onNavigate?: () => void;
  asMenu?: boolean;
}) {
  const { rows, highlight, role, plan, onRead, loading } = inbox;

  function onItemClick(event: MouseEvent<HTMLAnchorElement>, item: InboxRow) {
    if (item.kind === "assistant" && !canUseAssistant(plan)) {
      event.preventDefault();
      openPlanModal();
    }
    onRead?.(item);
    onNavigate?.();
  }

  if (rows.length === 0) {
    return (
      <p className="ss-head__inbox-empty">
        {loading
          ? "Загружаем уведомления…"
          : "Сюда придут сообщения, события по кастингам и обновления проектов, на которые вы подписались."}
      </p>
    );
  }

  return rows.map((item) => (
    <Link
      key={item.id}
      href={withRole(item.href, role)}
      className={`ss-head__inbox-item${highlight.has(item.id) || item.unread ? " is-new" : ""}`}
      data-kind={item.kind}
      role={asMenu ? "menuitem" : undefined}
      onClick={(event) => onItemClick(event, item)}
    >
      <span className="ss-head__inbox-kind">{item.kindLabel}</span>
      <span className="ss-head__inbox-time">{item.timeLabel || relTime(item.createdAt)}</span>
      <strong className="ss-head__inbox-title">{item.title}</strong>
      <span className="ss-head__inbox-text">{item.text}</span>
    </Link>
  ));
}

function FeedSection({ inbox, onNavigate }: { inbox: Inbox; onNavigate?: () => void }) {
  const { markSeen, ready, unreadN } = inbox;
  const marked = useRef(false);

  // Отмечаем прочитанным один раз — когда раздел открыт и данные уже загружены.
  useEffect(() => {
    if (!ready || marked.current) return;
    marked.current = true;
    markSeen();
  }, [ready, markSeen]);

  return (
    <section className="account-drawer__section" aria-label="Уведомления">
      <h2 className="account-drawer__title">
        Уведомления{unreadN ? ` · ${unreadN}` : ""}
      </h2>
      <div className="account-drawer__inbox">
        <InboxItems inbox={inbox} onNavigate={onNavigate} />
        {inbox.footer}
      </div>
    </section>
  );
}

function BellButton({ inbox }: { inbox: Inbox }) {
  const { unreadN, markSeen } = inbox;
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const badge = unreadN > 9 ? "9+" : unreadN ? String(unreadN) : "";

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    markSeen();
    setOpen(true);
  }

  return (
    <div className="ss-head__inbox-wrap">
      <button
        ref={btnRef}
        type="button"
        className={`ss-head__bell${open ? " is-open" : ""}`}
        aria-label={unreadN ? `Уведомления, ${unreadN}` : "Уведомления"}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={toggle}
      >
        <IconBell />
        {badge ? <span className="ss-head__bell-dot">{badge}</span> : null}
      </button>
      <DropdownMenu
        open={open}
        anchorRef={btnRef}
        onClose={close}
        align="right"
        className="ss-head__inbox"
        role="menu"
      >
        <div className="ss-head__inbox-head">
          Уведомления
          {inbox.status ? <span className="ss-head__inbox-status">{inbox.status}</span> : null}
        </div>
        <InboxItems inbox={inbox} onNavigate={close} asMenu />
        {inbox.footer}
      </DropdownMenu>
    </div>
  );
}

function DemoInboxFeed({ onNavigate }: { onNavigate?: () => void }) {
  return <FeedSection inbox={useDemoInbox()} onNavigate={onNavigate} />;
}

function ServerInboxFeed({ onNavigate }: { onNavigate?: () => void }) {
  return <FeedSection inbox={useServerInbox()} onNavigate={onNavigate} />;
}

function DemoInboxBell() {
  return <BellButton inbox={useDemoInbox()} />;
}

function ServerInboxBell() {
  return <BellButton inbox={useServerInbox()} />;
}

export function InboxFeed({ onNavigate }: { onNavigate?: () => void }) {
  const { user } = useAuth();
  return user && !user.isDemo ? <ServerInboxFeed onNavigate={onNavigate} /> : <DemoInboxFeed onNavigate={onNavigate} />;
}

export function InboxBell() {
  const { user } = useAuth();
  return user && !user.isDemo ? <ServerInboxBell /> : <DemoInboxBell />;
}
