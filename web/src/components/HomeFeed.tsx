"use client";

import Link from "next/link";
import { useState } from "react";
import { relTime } from "@/lib/inbox";
import { ruPlural } from "@/lib/labels";
import { withRole, type RoleId } from "@/lib/roles";
import type { FeedPost } from "@/lib/workspace";
import { FollowButton } from "./FollowButton";
import { ListSkeleton, LoadMore } from "./LoadMore";
import { useFeed, type FeedSuggestion } from "./workspace-store";
import styles from "./HomeFeed.module.css";

const AUTHOR_ROLE: Record<FeedPost["authorRole"], string> = {
  actor: "Актёр",
  casting: "Кастинг-директор",
  agent: "Агент",
};

const FALLBACK_AVATAR = "/assets/figma/avatar-04.png";

type Tab = "auto" | "global";

/** Лента на главной: «свои + подписки» (или общая, пока подписок нет) с постраничной догрузкой. */
export function HomeFeed({ role, meSlug, following }: { role: RoleId; meSlug: string; following: number }) {
  const [tab, setTab] = useState<Tab>("auto");
  const feed = useFeed(tab, { limit: 10 });
  const fallback = tab === "auto" && feed.mode === "global";
  const showSuggestions = tab === "auto" && feed.suggestions.length > 0 && (fallback || feed.items.length < 5);
  const canPost = role !== "agent";

  const lead =
    tab === "global"
      ? "Свежие посты всех участников"
      : fallback
        ? "Вы пока ни на кого не подписаны — показываем свежие посты всех участников"
        : "Ваши посты и посты тех, на кого вы подписаны";

  return (
    <section className="hub-block" aria-labelledby="home-feed-title">
      <header className="hub-block__head">
        <div>
          <h2 className="hub-block__title" id="home-feed-title">
            Лента
          </h2>
          <p className="hub-block__lead">{lead}</p>
        </div>
        {canPost ? (
          <Link href={withRole("/compose?type=post", role)} className="hub-block__link">
            Написать пост →
          </Link>
        ) : null}
      </header>

      <div className={`search-tabs ${styles.tabs}`} role="tablist" aria-label="Лента">
        {(
          [
            ["auto", following ? `Подписки · ${following}` : "Подписки"],
            ["global", "Все"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "search-tab is-on" : "search-tab"}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {showSuggestions ? <Suggestions people={feed.suggestions} role={role} /> : null}

      {feed.items.length ? (
        <>
          <div className="feed-list feed-list--compact" aria-busy={feed.loading}>
            {feed.items.map((post) => (
              <PostCard key={post.id} post={post} role={role} mine={post.authorSlug === meSlug} />
            ))}
          </div>
          <LoadMore list={feed} auto={false} label="Ещё посты" />
        </>
      ) : feed.loading ? (
        <ListSkeleton kind="row" rows={3} />
      ) : feed.error ? (
        <LoadMore list={feed} />
      ) : (
        <p className={styles.empty}>
          {tab === "auto" && !fallback
            ? "У ваших подписок пока нет постов."
            : "Постов пока нет."}{" "}
          {canPost ? <Link href={withRole("/compose?type=post", role)}>Написать первый →</Link> : null}
        </p>
      )}
    </section>
  );
}

function PostCard({ post, role, mine }: { post: FeedPost; role: RoleId; mine: boolean }) {
  const href = withRole(`/people/${encodeURIComponent(post.authorSlug)}`, role);
  return (
    <article className="feed-card">
      <div className="feed-card__top">
        <Link href={href} tabIndex={-1} aria-hidden>
          <img src={post.authorAvatar || FALLBACK_AVATAR} alt="" className="feed-card__avatar" width={40} height={40} />
        </Link>
        <div className="feed-card__who">
          <div className="feed-card__org">
            <Link href={href} className={styles.name}>
              {post.authorName}
            </Link>
          </div>
          <div className="feed-card__meta">
            {AUTHOR_ROLE[post.authorRole] ?? "Участник"} · {relTime(post.createdAt)}
          </div>
        </div>
        {mine ? <span className="tag tag-gray">Вы</span> : null}
      </div>
      <p className={`feed-card__text ${styles.post}`}>{post.text}</p>
    </article>
  );
}

function Suggestions({ people, role }: { people: FeedSuggestion[]; role: RoleId }) {
  return (
    <div className={styles.suggest}>
      <p className={styles.suggestTitle}>Кого почитать</p>
      {people.map((p) => {
        const href = withRole(`/people/${encodeURIComponent(p.slug)}`, role);
        return (
          <div key={p.slug} className={styles.person}>
            <img src={p.avatar || FALLBACK_AVATAR} alt="" className={styles.avatar} width={40} height={40} />
            <div className={styles.who}>
              <Link href={href} className={styles.name}>
                {p.name}
              </Link>
              <span className={styles.meta}>
                {[p.meta, `недавно ${p.posts} ${ruPlural(p.posts, "пост", "поста", "постов")}`].filter(Boolean).join(" · ")}
              </span>
            </div>
            <FollowButton kind="person" id={p.slug} size="sm" />
          </div>
        );
      })}
    </div>
  );
}
