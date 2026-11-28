"use client";

import type { FollowKind } from "@/lib/workspace";
import { ruPlural } from "@/lib/labels";
import { useWorkspace } from "./useWorkspace";
import { useFollow } from "./workspace-store";
import styles from "./FollowButton.module.css";

type Props = {
  kind: FollowKind;
  /** slug человека или id агентства. */
  id: string;
  /** Показать рядом число подписчиков. */
  showCount?: boolean;
  size?: "sm" | "md";
  className?: string;
};

/** «Подписаться» на человека или агентство: их посты попадут в ленту «Подписки». */
export function FollowButton({ kind, id, showCount = false, size = "md", className }: Props) {
  const { me, ready, flash, resync } = useWorkspace();
  const self = kind === "person" && id === me.slug;
  const { status, loaded, busy, toggle } = useFollow(kind, id, {
    enabled: ready && !self,
    onError: flash,
    onChange: resync,
  });
  if (self) return null;

  const following = Boolean(status?.following);
  const followers = status?.followers ?? 0;
  const btn = following ? "btn-secondary is-on" : "btn-primary";
  return (
    <span className={className ? `${styles.root} ${className}` : styles.root}>
      <button
        type="button"
        className={`${btn}${size === "sm" ? " btn-sm" : ""} ${styles.button}`}
        aria-pressed={following}
        disabled={!loaded || busy}
        onClick={toggle}
      >
        {following ? "Вы подписаны" : "Подписаться"}
      </button>
      {showCount && loaded ? (
        <span className={styles.count}>
          {followers} {ruPlural(followers, "подписчик", "подписчика", "подписчиков")}
        </span>
      ) : null}
    </span>
  );
}
