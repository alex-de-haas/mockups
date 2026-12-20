import { useEffect, useMemo, useRef, useState } from "react";
import { Menu, PanelLeft, RefreshCw } from "lucide-react";
import { useResource } from "./api";
import {
  common,
  groupCatalog,
  projectKey,
  projectLink,
  selectVersion,
  type Catalog,
  type Mockup,
} from "./model";
import { Navigator, preference, savePreference, useTheme } from "./Navigator";
import { Dialog, IconButton, Notice } from "./controls";
import { Gallery } from "./Gallery";
import { Viewer } from "./Viewer";

const compact = matchMedia("(max-width: 900px)");

export function App() {
  const [url, setUrl] = useState(() => new URL(location.href));
  const [mobile, setMobile] = useState(compact.matches);
  const [sidebar, setSidebar] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const { theme, control } = useTheme();
  const opener = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);

  const match = /^\/m\/([a-z0-9-]+)(?:\/v\/(\d+))?$/.exec(url.pathname);
  const id = match?.[1];
  const number = match?.[2] ? Number(match[2]) : undefined;
  const requested = url.searchParams.get("project");
  const { data: catalog, error: libraryError } = useResource<Catalog>("/api/catalog", refresh, "live");
  // A slow Hosty directory must never delay opening a direct link from a chat.
  const { data: item, error } = useResource<Mockup>(id && "/api/mockups/" + id, attempt, "live");
  const groups = useMemo(() => (catalog ? groupCatalog(catalog) : []), [catalog]);
  const preferenceKey = catalog && "mockups.project." + catalog.owner;
  const project = item?.project ?? catalog?.items.find((card) => card.id === id)?.project;
  const key = project ? projectKey(project) : (requested ?? (preferenceKey && preference(preferenceKey)));
  const group = groups.find((g) => projectKey(g.project) === key) ?? groups[0];
  const active = projectKey(project ?? group?.project ?? common);
  const refreshLibrary = () => setRefresh((n) => n + 1);
  const retry = () => (id ? setAttempt((n) => n + 1) : refreshLibrary());

  useEffect(() => {
    function back() {
      setDrawer(false);
      setExpanded(false);
      setUrl(new URL(location.href));
    }
    function resize() {
      setMobile(compact.matches);
      setDrawer(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !document.querySelector(":popover-open, dialog[open]"))
        setExpanded(false);
    }
    compact.addEventListener("change", resize);
    window.addEventListener("popstate", back);
    window.addEventListener("keydown", escape);
    return () => {
      compact.removeEventListener("change", resize);
      window.removeEventListener("popstate", back);
      window.removeEventListener("keydown", escape);
    };
  }, []);

  useEffect(() => {
    if (!id && requested === null && group) {
      const first = group.cards[0];
      history.replaceState(null, "", first ? "/m/" + first.id : projectLink(active));
      setUrl(new URL(location.href));
    }
  }, [id, requested, group, active]);

  useEffect(() => {
    if (preferenceKey && (project || (requested !== null && group))) savePreference(preferenceKey, active);
  }, [preferenceKey, active, project, group, requested]);

  function navigate(path: string) {
    const next = new URL(path, location.origin);
    if (next.href !== location.href) history.pushState(null, "", next);
    setDrawer(false);
    setExpanded(false);
    setUrl(next);
    requestAnimationFrame(() => main.current?.focus({ preventScroll: true }));
  }

  function toggle() {
    if (mobile) setDrawer(!drawer);
    else setSidebar(!sidebar);
    requestAnimationFrame(() => {
      if (mobile || sidebar) opener.current?.focus();
      else document.querySelector<HTMLElement>("aside .brand button")?.focus();
    });
  }

  const nav = (
    <Navigator
      themeControl={control}
      groups={groups}
      active={active}
      cardId={id}
      mobile={mobile}
      navigate={navigate}
      onClose={toggle}
      onRetry={refreshLibrary}
      error={libraryError ?? (catalog?.projects === null ? "Каталог Hosty недоступен" : undefined)}
    />
  );
  const menu = (mobile || !sidebar) && (
    <IconButton ref={opener} label="Открыть меню" onClick={toggle}>
      {mobile ? <Menu /> : <PanelLeft />}
    </IconButton>
  );
  const version = item && selectVersion(item, number);
  const header = (
    <header className="bar">
      {menu}
      <h1 className="truncate flex-1">{project?.name ?? group?.project.name ?? "Mockups"}</h1>
      <IconButton label={id ? "Обновить макет" : "Обновить библиотеку"} onClick={retry}>
        <RefreshCw />
      </IconButton>
    </header>
  );

  function content() {
    if (!id) {
      if (!group || requested === null)
        return (
          <>
            {header}
            <Notice error={libraryError} retry={retry} />
          </>
        );
      return <Gallery key={active} group={group} menu={menu} navigate={navigate} onRefresh={retry} />;
    }
    if (!item)
      return (
        <>
          {header}
          <Notice error={error} retry={retry}>
            {error && (
              <button className="button" onClick={() => navigate(projectLink(active))}>
                В библиотеку
              </button>
            )}
          </Notice>
        </>
      );
    if (!version)
      return (
        <>
          {header}
          <Notice error={"Вариант v" + number + " удалён или недоступен"}>
            <p>Откройте актуальную версию макета «{item.title}».</p>
            <button className="button primary" onClick={() => navigate("/m/" + id)}>
              {item.main ? "Открыть основную v" + item.main : "К текущему макету"}
            </button>
          </Notice>
        </>
      );
    return (
      <Viewer
        key={id}
        item={item}
        version={version}
        query={url.searchParams}
        menu={menu}
        expanded={expanded}
        onExpand={() => setExpanded(!expanded)}
        navigate={(path) => {
          if (path !== location.pathname + location.search) history.pushState(null, "", path);
          setUrl(new URL(location.href));
        }}
      />
    );
  }

  return (
    <div className="workspace" data-theme={theme} data-expanded={expanded}>
      {mobile ? (
        <Dialog title="Библиотека" open={drawer} className="drawer" onClose={() => setDrawer(false)}>
          {nav}
        </Dialog>
      ) : (
        <div className="rail" hidden={!sidebar || expanded}>
          {nav}
        </div>
      )}
      <main ref={main} tabIndex={-1}>
        {content()}
      </main>
    </div>
  );
}
