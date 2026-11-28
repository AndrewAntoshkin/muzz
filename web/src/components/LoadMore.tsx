"use client";

import { useEffect, useRef } from "react";
import type { ListState } from "./workspace-store";
import styles from "./LoadMore.module.css";

type Props = {
  list: Pick<ListState<unknown>, "hasMore" | "loadingMore" | "loadMore" | "error" | "retry" | "items" | "total">;
  /** Подгружать сами при прокрутке к концу (кнопка остаётся запасным вариантом). */
  auto?: boolean;
  label?: string;
};

/** Ближайший прокручиваемый предок: у страниц прокручивается не окно, а колонка. */
function scrollParent(el: HTMLElement) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflow = getComputedStyle(p).overflowY;
    if (overflow === "auto" || overflow === "scroll" || overflow === "overlay") return p;
  }
  return null;
}

/** Конец постраничного списка: догрузка при прокрутке, кнопка «Показать ещё», ошибка с повтором. */
export function LoadMore({ list, auto = true, label = "Показать ещё" }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const { hasMore, loadingMore, loadMore, error } = list;

  useEffect(() => {
    const el = ref.current;
    if (!auto || !el || !hasMore || loadingMore || error) return;
    const root = scrollParent(el);
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadMore();
      },
      { root, rootMargin: "0px 0px 600px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [auto, hasMore, loadingMore, loadMore, error]);

  if (error) {
    return (
      <div className={styles.root} role="status">
        <p className={styles.note}>{error}</p>
        <button type="button" className="btn-secondary btn-sm" onClick={list.retry}>
          Повторить
        </button>
      </div>
    );
  }
  if (!hasMore) return null;
  const shown = list.items.length;
  return (
    <div ref={ref} className={styles.root}>
      <button type="button" className="btn-secondary btn-sm" onClick={loadMore} disabled={loadingMore}>
        {loadingMore ? "Загружаем…" : label}
      </button>
      {list.total !== undefined && list.total > shown ? (
        <p className={styles.note}>
          Показано {shown} из {list.total}
        </p>
      ) : null}
    </div>
  );
}

/** Заглушка на время первой загрузки страницы списка. */
export function ListSkeleton({ rows = 6, kind = "card" }: { rows?: number; kind?: "card" | "row" }) {
  return (
    <div className={kind === "card" ? styles.skeleton : undefined} aria-busy="true" aria-label="Загрузка">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={kind === "card" ? styles.skeletonCard : styles.skeletonRow} style={kind === "row" ? { marginBottom: 10 } : undefined} />
      ))}
    </div>
  );
}
