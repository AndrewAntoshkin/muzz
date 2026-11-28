"use client";

import Link from "next/link";
import { useState } from "react";
import { CatalogFilterBar, CatalogSearchField } from "@/components/CatalogFilterBar";
import { ProjectTile } from "@/components/CatalogTiles";
import { IconCheck, IconFilm, IconFolder, IconPin, IconProject } from "@/components/icons";
import { ListSkeleton, LoadMore } from "@/components/LoadMore";
import { useDemoRole } from "@/components/useDemoRole";
import { useWorkspace } from "@/components/useWorkspace";
import { useDebounced, useProjectList } from "@/components/workspace-store";
import { CITY_FILTERS, FORMAT_FILTERS, PLATFORM_FILTERS, PROJECT_STATUS_FILTERS, ruCount } from "@/lib/labels";
import { withRole } from "@/lib/roles";

export default function ProjectsPage() {
  const { role } = useDemoRole();
  const { castingsForProject } = useWorkspace();
  const [q, setQ] = useState("");
  const [format, setFormat] = useState("");
  const [city, setCity] = useState("");
  const [platform, setPlatform] = useState("");
  const [status, setStatus] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const query = useDebounced(q.trim(), 300);

  // Фильтры и поиск — на сервере; кастинг-директор видит только свои проекты.
  const list = useProjectList({
    owner: role === "casting" ? "me" : undefined,
    q: query,
    format,
    status,
    city,
    platform,
    open: openOnly,
  });
  const filtered = Boolean(q || format || city || platform || status || openOnly);

  function reset() {
    setQ("");
    setFormat("");
    setCity("");
    setPlatform("");
    setStatus("");
    setOpenOnly(false);
  }

  return (
    <div className="app-main__body app-main__body--catalog">
      <main className="page-area">
        <div className="page-scroll catalog-page" id="projects-catalog">
          <header className="catalog-page__head catalog-page__head--row">
            <p className="catalog-page__lead catalog-page__lead--solo">
              {role === "casting"
                ? "Ваши проекты — производство, кастинги и команда"
                : role === "agent"
                  ? "Проекты платформ — роли, куда можно предложить ростер"
                  : "Все проекты в производстве: кино, сериалы и площадки"}
            </p>
            {role === "casting" ? (
              <Link href={withRole("/compose?type=project", role)} className="btn-primary btn-sm catalog-page__cta">
                Создать проект
              </Link>
            ) : null}
          </header>

          <CatalogSearchField
            value={q}
            onChange={setQ}
            placeholder="Название, студия, платформа или город…"
            ariaLabel="Поиск по проектам"
          />
          <CatalogFilterBar
            filters={[
              {
                id: "format",
                icon: <IconFilm />,
                placeholder: "Формат",
                value: format,
                options: FORMAT_FILTERS,
                onChange: setFormat,
              },
              {
                id: "status",
                icon: <IconFolder />,
                placeholder: "Этап",
                value: status,
                options: PROJECT_STATUS_FILTERS,
                onChange: setStatus,
              },
              {
                id: "city",
                icon: <IconPin />,
                placeholder: "Город",
                value: city,
                options: CITY_FILTERS,
                onChange: setCity,
              },
              {
                id: "platform",
                icon: <IconProject />,
                placeholder: "Платформа",
                value: platform,
                options: PLATFORM_FILTERS,
                onChange: setPlatform,
              },
            ]}
            toggle={{
              icon: <IconCheck />,
              label: "Только с кастингом",
              on: openOnly,
              onToggle: () => setOpenOnly((v) => !v),
            }}
            onReset={reset}
            countLabel={list.total === undefined ? "…" : ruCount(list.total, "проект", "проекта", "проектов")}
          />

          <div className="catalog-results">
            {list.items.length ? (
              <>
                <div className="casting-grid" role="list" aria-busy={list.loading}>
                  {list.items.map((p) => (
                    <ProjectTile key={p.slug} p={p} role={role} related={castingsForProject(p.slug)} />
                  ))}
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
                    Пока нет проектов.{" "}
                    <Link href={withRole("/compose?type=project", role)}>Создать первый →</Link>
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
