"use client";

import { decodeSlug } from "@/lib/workspace";
import { useWorkspace } from "@/components/useWorkspace";
import { ResponseCards } from "@/components/ResponsesBoard";
import { ListSkeleton, LoadMore } from "@/components/LoadMore";
import { useApplicationList, useCastingDetail } from "@/components/workspace-store";
import { ruPlural } from "@/lib/labels";

export function CastingResponsesView({ slug }: { slug: string }) {
  const { role, getCasting, getProject } = useWorkspace();
  const castingSlug = decodeSlug(slug);
  const { casting, project, status } = useCastingDetail(castingSlug);
  const list = useApplicationList({ casting: castingSlug }, { enabled: status === "ready" });
  const total = list.total ?? list.items.length;

  if (status === "loading") {
    return (
      <div className="app-main__body app-main__body--catalog">
        <main className="page-area">
          <div className="page-scroll catalog-page">
            <p className="catalog-page__lead catalog-page__lead--solo">Загрузка…</p>
          </div>
        </main>
      </div>
    );
  }

  if (!casting) {
    return (
      <div className="app-main__body app-main__body--catalog">
        <main className="page-area">
          <div className="page-scroll catalog-page">
            <p className="catalog-page__lead catalog-page__lead--solo">
              {status === "error" ? "Не удалось загрузить кастинг — обновите страницу" : "Кастинг не найден"}
            </p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="app-main__body app-main__body--catalog">
      <main className="page-area">
        <div className="page-scroll catalog-page">
          <header className="catalog-page__head catalog-page__head--row">
            <p className="catalog-page__lead catalog-page__lead--solo">
              {casting.title}
              {project ? ` · ${project.title}` : ""}
              {list.total === undefined && list.loading ? "" : ` · ${total} ${ruPlural(total, "отклик", "отклика", "откликов")}`}
            </p>
            {casting.scenesPdf ? (
              <a href={casting.scenesPdf} className="btn-secondary btn-sm catalog-page__cta" download>
                Сцены (.pdf)
              </a>
            ) : null}
          </header>

          {list.items.length ? (
            <>
              <ResponseCards
                rows={list.items}
                role={role}
                from="casting"
                getCasting={getCasting}
                getProject={getProject}
              />
              <LoadMore list={list} />
            </>
          ) : list.loading ? (
            <ListSkeleton kind="row" rows={4} />
          ) : list.error ? (
            <LoadMore list={list} />
          ) : (
            <p className="catalog-empty">Пока нет откликов на этот кастинг.</p>
          )}
        </div>
      </main>
    </div>
  );
}
