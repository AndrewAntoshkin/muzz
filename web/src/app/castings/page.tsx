"use client";

import Link from "next/link";
import { useState } from "react";
import { CatalogFilterBar, CatalogSearchField } from "@/components/CatalogFilterBar";
import { CastingTile } from "@/components/CatalogTiles";
import { IconCheck, IconFaces, IconPin } from "@/components/icons";
import { ListSkeleton, LoadMore } from "@/components/LoadMore";
import { useDemoRole } from "@/components/useDemoRole";
import { useWorkspace } from "@/components/useWorkspace";
import { useCastingList, useDebounced } from "@/components/workspace-store";
import { CASTING_ROLE_FILTERS, CITY_FILTERS, ruCount } from "@/lib/labels";
import { withRole } from "@/lib/roles";

export default function CastingsPage() {
  const { role } = useDemoRole();
  const { getProject, responseCount } = useWorkspace();
  const [q, setQ] = useState("");
  const [roleKind, setRoleKind] = useState("");
  const [city, setCity] = useState("");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const query = useDebounced(q.trim(), 300);

  // Фильтры и поиск — на сервере; кастинг-директор видит только свои кастинги.
  const list = useCastingList({
    owner: role === "casting" ? "me" : undefined,
    q: query,
    role: roleKind,
    city,
    urgent: urgentOnly,
  });
  const filtered = Boolean(q || roleKind || city || urgentOnly);

  function reset() {
    setQ("");
    setRoleKind("");
    setCity("");
    setUrgentOnly(false);
  }

  return (
    <div className="app-main__body app-main__body--catalog">
      <main className="page-area">
        <div className="page-scroll catalog-page" id="castings-catalog">
          <header className="catalog-page__head catalog-page__head--row">
            <p className="catalog-page__lead catalog-page__lead--solo">
              {role === "casting"
                ? "Ваши открытые роли — отклики и дедлайны"
                : role === "agent"
                  ? "Роли, куда можно предложить актёров из ростера"
                  : "Все открытые роли в кино, сериалах и рекламе"}
            </p>
            {role === "casting" ? (
              <Link href={withRole("/compose?type=casting", role)} className="btn-primary btn-sm catalog-page__cta">
                Новый кастинг
              </Link>
            ) : null}
          </header>

          <CatalogSearchField
            value={q}
            onChange={setQ}
            placeholder="Название, роль, студия или город…"
            ariaLabel="Поиск по кастингам"
          />
          <CatalogFilterBar
            filters={[
              {
                id: "role",
                icon: <IconFaces />,
                placeholder: "Роль",
                value: roleKind,
                options: CASTING_ROLE_FILTERS,
                onChange: setRoleKind,
              },
              {
                id: "city",
                icon: <IconPin />,
                placeholder: "Город",
                value: city,
                options: CITY_FILTERS,
                onChange: setCity,
              },
            ]}
            toggle={{
              icon: <IconCheck />,
              label: "Только срочные",
              on: urgentOnly,
              onToggle: () => setUrgentOnly((v) => !v),
            }}
            onReset={reset}
            countLabel={list.total === undefined ? "…" : ruCount(list.total, "кастинг", "кастинга", "кастингов")}
          />

          <div className="catalog-results">
            {list.items.length ? (
              <>
                <div className="casting-grid" role="list" aria-busy={list.loading}>
                  {list.items.map((c) => {
                    const project = getProject(c.projectSlug);
                    return (
                      <CastingTile
                        key={c.slug}
                        c={c}
                        role={role}
                        responses={responseCount(c)}
                        projectTitle={project?.title}
                        projectStudio={project?.studio}
                      />
                    );
                  })}
                </div>
                <LoadMore list={list} />
              </>
            ) : list.loading ? (
              <ListSkeleton />
            ) : list.error ? (
              <LoadMore list={list} />
            ) : (
              <p className="catalog-empty">
                {role === "casting" && !filtered ? (
                  <>
                    Пока нет опубликованных кастингов.{" "}
                    <Link href={withRole("/compose?type=casting", role)}>Создать первый →</Link>
                  </>
                ) : (
                  <>
                    По запросу ничего не найдено.{" "}
                    <button type="button" className="btn-ghost" onClick={reset}>
                      Сбросить
                    </button>
                  </>
                )}
              </p>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
