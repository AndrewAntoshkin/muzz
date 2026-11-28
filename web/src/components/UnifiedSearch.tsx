"use client";

import { useEffect, useMemo, useState } from "react";
import { CatalogFilterBar, CatalogSearchField } from "@/components/CatalogFilterBar";
import { CastingTile, ProjectTile } from "@/components/CatalogTiles";
import { IconCheck, IconFaces, IconFilm, IconFolder, IconPin, IconProject } from "@/components/icons";
import { LoadMore } from "@/components/LoadMore";
import { PersonCard } from "@/components/PersonCard";
import { useDemoRole } from "@/components/useDemoRole";
import { useWorkspace } from "@/components/useWorkspace";
import { useCastingList, useDebounced, useProjectList } from "@/components/workspace-store";
import {
  ACTOR_PROFESSION_FILTERS,
  CASTING_ROLE_FILTERS,
  CITY_FILTERS,
  FORMAT_FILTERS,
  PLATFORM_FILTERS,
  PROJECT_STATUS_FILTERS,
  peopleCountLabel,
  ruCount,
} from "@/lib/labels";
import type { FaceCard } from "@/lib/people";
import { fetchFaces } from "@/lib/people-query";

type Tab = "all" | "people" | "projects" | "castings";

const PEOPLE_PREVIEW = 10;
const PREVIEW = 6;

function matchesQuery(hay: string, query: string) {
  if (!query) return true;
  return hay.toLowerCase().includes(query);
}

function personHay(p: FaceCard) {
  return `${p.name} ${p.role} ${p.city} ${p.profession}`;
}

export function UnifiedSearch({
  people,
  peopleTotal,
  remote = false,
}: {
  people: FaceCard[];
  peopleTotal?: number;
  remote?: boolean;
}) {
  const { role } = useDemoRole();
  const { getProject, castingsForProject, responseCount } = useWorkspace();
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [profession, setProfession] = useState("");
  const [format, setFormat] = useState("");
  const [city, setCity] = useState("");
  const [platform, setPlatform] = useState("");
  const [status, setStatus] = useState("");
  const [roleKind, setRoleKind] = useState("");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const [remotePeople, setRemotePeople] = useState(people);
  const [remoteTotal, setRemoteTotal] = useState(peopleTotal ?? people.length);
  const [loadingMore, setLoadingMore] = useState(false);

  const query = q.trim().toLowerCase();

  const localMatched = useMemo(
    () =>
      people.filter((p) => {
        if (profession && p.profession !== profession) return false;
        if (city && p.city !== city) return false;
        return matchesQuery(personHay(p), query);
      }),
    [people, profession, city, query],
  );
  const matchedPeople = remote ? remotePeople : localMatched;
  const peopleCount = remote ? remoteTotal : localMatched.length;

  useEffect(() => {
    if (!remote) return;
    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      void fetchFaces({
        q,
        profession,
        city,
        kind: "actors",
        limit: 96,
        offset: 0,
      })
        .then((data) => {
          if (ac.signal.aborted) return;
          setRemotePeople(data.items);
          setRemoteTotal(data.total);
        })
        .catch(() => {
          if (!ac.signal.aborted) {
            setRemotePeople([]);
            setRemoteTotal(0);
          }
        });
    }, 200);
    return () => {
      ac.abort();
      window.clearTimeout(timer);
    };
  }, [q, profession, city, remote]);

  const debounced = useDebounced(q.trim(), 300);
  const projectList = useProjectList(
    { q: debounced, format, city, platform, status, open: openOnly, limit: tab === "all" ? PREVIEW : 24 },
    { enabled: tab !== "people" && tab !== "castings" && !urgentOnly && !roleKind },
  );
  const castingList = useCastingList(
    { q: debounced, format, city, platform, role: roleKind, urgent: urgentOnly, limit: tab === "all" ? PREVIEW : 24 },
    { enabled: tab !== "people" && tab !== "projects" && !status && !openOnly },
  );
  const matchedProjects = projectList.items;
  const matchedCastings = castingList.items;
  const projectTotal = projectList.total ?? matchedProjects.length;
  const castingTotal = castingList.total ?? matchedCastings.length;

  useEffect(() => {
    if (remote) return;
    setRemotePeople(people);
  }, [people, remote]);

  const projectsOn = tab !== "people" && tab !== "castings" && !urgentOnly && !roleKind;
  const castingsOn = tab !== "people" && tab !== "projects" && !status && !openOnly;
  const visibleProjects = projectsOn ? matchedProjects : [];
  const visibleCastings = castingsOn ? matchedCastings : [];
  const showPeople = tab === "all" || tab === "people";
  const peopleShown = tab === "people" ? matchedPeople : matchedPeople.slice(0, PEOPLE_PREVIEW);

  const empty =
    (!showPeople || peopleCount === 0) &&
    visibleProjects.length === 0 &&
    visibleCastings.length === 0;

  const total =
    (showPeople ? peopleCount : 0) + (projectsOn ? projectTotal : 0) + (castingsOn ? castingTotal : 0);

  function reset() {
    setQ("");
    setTab("all");
    setProfession("");
    setFormat("");
    setCity("");
    setPlatform("");
    setStatus("");
    setRoleKind("");
    setUrgentOnly(false);
    setOpenOnly(false);
  }

  const countLabel =
    tab === "people"
      ? peopleCountLabel(peopleCount)
      : tab === "projects"
        ? ruCount(matchedProjects.length, "проект", "проекта", "проектов")
        : tab === "castings"
          ? ruCount(matchedCastings.length, "кастинг", "кастинга", "кастингов")
          : ruCount(total, "результат", "результата", "результатов");

  const filters =
    tab === "people"
      ? [
          {
            id: "profession",
            icon: <IconFaces />,
            placeholder: "Роль",
            value: profession,
            options: ACTOR_PROFESSION_FILTERS,
            onChange: setProfession,
          },
          {
            id: "city",
            icon: <IconPin />,
            placeholder: "Город",
            value: city,
            options: CITY_FILTERS,
            onChange: setCity,
          },
        ]
      : tab === "projects"
        ? [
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
          ]
        : tab === "castings"
          ? [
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
            ]
          : [
              {
                id: "profession",
                icon: <IconFaces />,
                placeholder: "Роль",
                value: profession,
                options: ACTOR_PROFESSION_FILTERS,
                onChange: setProfession,
              },
              {
                id: "format",
                icon: <IconFilm />,
                placeholder: "Формат",
                value: format,
                options: FORMAT_FILTERS,
                onChange: setFormat,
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
            ];

  const toggle =
    tab === "projects"
      ? {
          icon: <IconCheck />,
          label: "Только с кастингом",
          on: openOnly,
          onToggle: () => setOpenOnly((v) => !v),
        }
      : tab === "people"
        ? undefined
        : {
            icon: <IconCheck />,
            label: "Только срочные",
            on: urgentOnly,
            onToggle: () => setUrgentOnly((v) => !v),
          };

  return (
    <div className="page-scroll catalog-page catalog-page--wide" id="unified-search">
      <header className="catalog-page__head catalog-page__head--row">
        <p className="catalog-page__lead catalog-page__lead--solo">
          Вся лента: актёры, проекты в производстве и открытые кастинги
        </p>
      </header>

      <div className="catalog-stats catalog-stats--3" aria-label="Сводка">
        <button type="button" className="catalog-stat" onClick={() => setTab("people")}>
          <strong>{peopleCount}</strong>
          <span>актёров</span>
          <em>в базе</em>
        </button>
        <button type="button" className="catalog-stat" onClick={() => setTab("projects")}>
          <strong>{matchedProjects.length}</strong>
          <span>проектов</span>
          <em>в производстве</em>
        </button>
        <button type="button" className="catalog-stat" onClick={() => setTab("castings")}>
          <strong>{matchedCastings.length}</strong>
          <span>кастингов</span>
          <em>открыты</em>
        </button>
      </div>

      <CatalogSearchField
        value={q}
        onChange={setQ}
        placeholder="Имя, проект, студия, платформа или город…"
        ariaLabel="Поиск по базе"
      />
      <CatalogFilterBar filters={filters} toggle={toggle} onReset={reset} countLabel={countLabel} />

      <div className="search-tabs">
        {(
          [
            ["all", "Все"],
            ["people", "Актёры"],
            ["projects", "Проекты"],
            ["castings", "Кастинги"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? "search-tab is-on" : "search-tab"}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {empty ? (
        <p className="catalog-empty">
          По запросу ничего не найдено.{" "}
          <button type="button" className="btn-ghost" onClick={reset}>
            Сбросить
          </button>
        </p>
      ) : (
        <div className="catalog-results">
          {showPeople && peopleCount ? (
            <section className="catalog-section">
              {tab === "all" ? (
                <header className="catalog-section__head">
                  <h2 className="catalog-section__title">Актёры</h2>
                  {peopleCount > PEOPLE_PREVIEW ? (
                    <button type="button" className="catalog-section__link" onClick={() => setTab("people")}>
                      Все {peopleCount} →
                    </button>
                  ) : null}
                </header>
              ) : null}
              <div className="faces-grid faces-grid--5" aria-live="polite">
                {peopleShown.map((p) => (
                  <PersonCard key={p.slug} person={p} />
                ))}
              </div>
              {tab === "people" && matchedPeople.length < peopleCount ? (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ margin: "20px auto", display: "block" }}
                  disabled={loadingMore}
                  onClick={() => {
                    if (!remote) return;
                    setLoadingMore(true);
                    void fetchFaces({
                      q,
                      profession,
                      city,
                      kind: "actors",
                      limit: 96,
                      offset: matchedPeople.length,
                    })
                      .then((data) => {
                        setRemotePeople((cur) => {
                          const have = new Set(cur.map((p) => p.slug));
                          return [...cur, ...data.items.filter((p) => !have.has(p.slug))];
                        });
                        setRemoteTotal(data.total);
                      })
                      .finally(() => setLoadingMore(false));
                  }}
                >
                  {loadingMore ? "Загрузка…" : `Показать ещё (${peopleCount - matchedPeople.length})`}
                </button>
              ) : null}
            </section>
          ) : null}

          {visibleProjects.length ? (
            <section className="catalog-section">
              {tab === "all" ? (
                <header className="catalog-section__head">
                  <h2 className="catalog-section__title">Проекты</h2>
                  <button type="button" className="catalog-section__link" onClick={() => setTab("projects")}>
                    Все {projectTotal} →
                  </button>
                </header>
              ) : null}
              <div className="casting-grid" role="list">
                {visibleProjects.map((p) => (
                  <ProjectTile key={p.slug} p={p} role={role} related={castingsForProject(p.slug)} />
                ))}
              </div>
              {tab === "projects" ? <LoadMore list={projectList} /> : null}
            </section>
          ) : null}

          {visibleCastings.length ? (
            <section className="catalog-section">
              {tab === "all" ? (
                <header className="catalog-section__head">
                  <h2 className="catalog-section__title">Кастинги</h2>
                  <button type="button" className="catalog-section__link" onClick={() => setTab("castings")}>
                    Все {castingTotal} →
                  </button>
                </header>
              ) : null}
              <div className="casting-grid" role="list">
                {visibleCastings.map((c) => {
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
              {tab === "castings" ? <LoadMore list={castingList} /> : null}
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
