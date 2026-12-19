import { useEffect, useMemo, useState } from "react";
import { Boxes, Box, Grid2X2, Layers, Menu, Search, X, RefreshCw, ArrowUpRight } from "lucide-react";
import { useCover, useResource } from "./api";
import {
  common,
  projectKey,
  variantsLabel,
  type Card,
  type Catalog,
  type Bundle,
  type Project,
} from "./model";
import { buildFrame } from "./frame";

export function Mark({ className }: { className?: string }) {
  return (
    <svg className={className} width="36" height="36" viewBox="0 0 34 34" fill="none" aria-hidden="true">
      <rect width="34" height="34" rx="10" fill="#222321" />
      <path d="M7 24V10l9 7 10-8v15h-4V17l-6 5-5-4v6z" fill="#ff8045" />
    </svg>
  );
}

export function Notice({
  error,
  retry,
  className,
}: {
  error?: string;
  retry?: () => void;
  className?: string;
}) {
  return (
    <div className={"notice " + (className ?? "")} role={error ? "alert" : "status"}>
      <p>{error ?? "Загружаем макеты…"}</p>
      {error && retry && (
        <button className="button" onClick={retry}>
          <RefreshCw />
          Повторить
        </button>
      )}
    </div>
  );
}

function Filter({ label, value, change }: { label: string; value: string; change: (q: string) => void }) {
  return (
    <label className="filter">
      <Search />
      <input
        aria-label={label}
        type="search"
        placeholder={label}
        value={value}
        onChange={(event) => change(event.currentTarget.value)}
      />
    </label>
  );
}

function ProjectIcon({ project }: { project: Project }) {
  const [broken, setBroken] = useState(false);
  if (project.appId === "common") return <Boxes />;
  if (project.appId === "haas.mockups") return <Mark className="size-5" />;
  if (project.iconUrl && !broken)
    return <img alt="" className="size-5 rounded" src={project.iconUrl} onError={() => setBroken(true)} />;
  return <Box />;
}

function StaticPreview({ path }: { path: string }) {
  const { data } = useResource<Bundle>(path);
  const html = useMemo(() => {
    if (!data) return;
    try {
      return buildFrame(data, "index.html", true);
    } catch {
      return;
    }
  }, [data]);
  return html ? (
    <iframe aria-hidden="true" tabIndex={-1} sandbox="" title="Обложка" srcDoc={html} />
  ) : (
    <Layers />
  );
}

function Thumbnail({ item }: { item: Card }) {
  const path = "/api/mockups/" + item.id + "/v/" + item.number;
  const src = useCover(item.cover ? path + "/cover" : undefined);
  return (
    <a className="tile" href={"/m/" + item.id}>
      <div className="thumbnail" inert>
        {src ? (
          <img alt="" src={src} />
        ) : !item.cover && item.small ? (
          <StaticPreview path={path + "/bundle"} />
        ) : (
          <Layers />
        )}
      </div>
      <div className="caption">
        <div className="min-w-0">
          <h2>{item.title}</h2>
          {item.variants > 0 && <span>{variantsLabel(item.variants)}</span>}
        </div>
        <ArrowUpRight />
      </div>
    </a>
  );
}

export function Gallery({ requested }: { requested: string | null }) {
  const [attempt, refresh] = useState(0);
  const retry = () => refresh((n) => n + 1);
  const { data, error } = useResource<Catalog>("/api/catalog", attempt, "live");
  const [show, toggle] = useState(false);
  const [search, filter] = useState("");
  const [projectName, find] = useState("");
  const [only, limit] = useState(false);
  useEffect(() => {
    function close(e: KeyboardEvent) {
      if (e.key === "Escape") toggle(false);
    }
    function restore(e: PageTransitionEvent) {
      if (e.persisted) refresh((n) => n + 1);
    }
    window.addEventListener("pageshow", restore);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("keydown", close);
    };
  }, []);
  if (!data) return <Notice error={error} retry={retry} />;
  const projects = new Map<string, Project>();
  const occupied = new Set<string>();
  for (const card of data.items) {
    const key = projectKey(card.project);
    if (key !== "common") projects.set(key, card.project);
    occupied.add(key);
  }
  for (const p of data.projects ?? []) projects.set(projectKey(p), p);
  const savedKey = "mockups.project." + data.owner;
  let key = requested;
  try {
    key ??= localStorage.getItem(savedKey);
  } catch {
    /* Embedded storage can be disabled. */
  }
  const current = projects.get(key ?? "") ?? common;
  const active = projectKey(current);
  const list = [...projects.values()]
    .filter(
      (p) =>
        (!only || occupied.has(projectKey(p))) &&
        p.name.toLowerCase().includes(projectName.toLowerCase().trim()),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const cards = data.items.filter(
    (i) =>
      projectKey(i.project) === active &&
      [i.title, ...i.screens].some((s) => s.toLowerCase().includes(search.trim().toLowerCase())),
  );
  const projectLink = (p: Project) => {
    const id = projectKey(p);
    return (
      <a
        key={id}
        href={"/?project=" + encodeURIComponent(id)}
        aria-current={active === id ? "page" : undefined}
        onClick={() => {
          try {
            localStorage.setItem(savedKey, id);
          } catch {
            /* Optional preference. */
          }
        }}
      >
        <ProjectIcon project={p} />
        <span className="truncate">{p.name}</span>
      </a>
    );
  };
  return (
    <main className="gallery">
      {show && <button aria-label="Закрыть проекты" className="shade" onClick={() => toggle(false)} />}
      <aside className="sidebar" data-open={show}>
        <div className="brand">
          <Mark />
          Mockups
          <button className="icon compact" aria-label="Закрыть" onClick={() => toggle(false)}>
            <X />
          </button>
        </div>
        <nav aria-label="Разделы">{projectLink(common)}</nav>
        <div className="section-title">Проекты</div>
        <Filter label="Поиск приложений" value={projectName} change={find} />
        <label className="check">
          <input type="checkbox" checked={only} onChange={(e) => limit(e.target.checked)} />С макетами
        </label>
        <nav className="projects" aria-label="Проекты">
          {list.map(projectLink)}
          {!list.length && data.projects && <p className="muted text-sm p-2">Нет подходящих проектов</p>}
          {!data.projects && <Notice error="Каталог Hosty недоступен" retry={retry} />}
        </nav>
      </aside>
      <section className="library">
        <header className="gallery-head">
          <button className="icon compact" aria-label="Проекты" onClick={() => toggle(true)}>
            <Menu />
          </button>
          <h1>{current.name}</h1>
          <Filter label="Поиск макетов и экранов" value={search} change={filter} />
          <button className="icon" aria-label="Обновить каталог" title="Обновить каталог" onClick={retry}>
            <RefreshCw />
          </button>
        </header>
        <div className="tiles">
          {cards.map((card) => (
            <Thumbnail key={card.id} item={card} />
          ))}
        </div>
        {!cards.length && (
          <div className="empty">
            <Grid2X2 />
            <h2>{search ? "Ничего не найдено" : "Здесь пока нет макетов"}</h2>
            <p>
              {search
                ? "Попробуйте другое название экрана или макета."
                : "Попросите агента в чате опубликовать первый макет в разделе «" + current.name + "»."}
            </p>
          </div>
        )}
      </section>
    </main>
  );
}
