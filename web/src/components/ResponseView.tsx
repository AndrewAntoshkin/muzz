"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { withRole } from "@/lib/roles";
import { useWorkspace } from "@/components/useWorkspace";
import { ResponseDetailPage } from "@/components/ResponseDetailPage";
import { useApplicationDetail } from "@/components/workspace-store";

export function ResponseView({ id }: { id: string }) {
  return (
    <Suspense>
      <ResponseViewInner id={id} />
    </Suspense>
  );
}

function ResponseViewInner({ id }: { id: string }) {
  const params = useSearchParams();
  const fromAll = params.get("from") === "all";
  const { role, getCasting, getProject, setAppStatus } = useWorkspace();
  const { application: item, status } = useApplicationDetail(id);
  const casting = item ? getCasting(item.castingSlug) : null;
  const project = casting ? getProject(casting.projectSlug) : null;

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

  if (!item) {
    return (
      <div className="app-main__body app-main__body--catalog">
        <main className="page-area">
          <div className="page-scroll catalog-page">
            <p className="catalog-page__lead catalog-page__lead--solo">
              {status === "error" ? "Не удалось загрузить отклик — обновите страницу" : "Отклик не найден"}
            </p>
            <Link href={withRole("/responses", role)} className="btn-secondary btn-sm">
              Все отклики
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <ResponseDetailPage
      item={item}
      role={role}
      casting={casting}
      project={project}
      onStatus={(status) => setAppStatus(item.id, status)}
      fromAll={fromAll}
    />
  );
}
