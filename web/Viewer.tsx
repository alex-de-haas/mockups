import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  CircleHelp,
  Copy,
  Check,
  X,
  Layers,
  PanelLeft,
  RotateCcw,
  Monitor,
  Smartphone,
  Tablet,
  Maximize,
  Minimize,
} from "lucide-react";
import { useResource } from "./api";
import { Mark, Notice } from "./Gallery";
import { buildFrame } from "./frame";
import {
  localPath,
  projectKey,
  selection,
  selectVersion,
  versionLink,
  type Bundle,
  type Mockup,
  type Version,
} from "./model";

function Prototype({ files, start, title }: { files: Bundle; start: string; title: string }) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const [entry, open] = useState(start);
  const src = useMemo(() => {
    try {
      return buildFrame(files, entry);
    } catch {
      return;
    }
  }, [files, entry]);
  useEffect(() => {
    function navigate(event: MessageEvent) {
      if (
        event.origin !== "null" ||
        event.source !== iframe.current?.contentWindow ||
        event.data?.kind !== "mockups.page" ||
        typeof event.data.path !== "string" ||
        event.data.path.length > 512
      )
        return;
      const path = localPath(event.data.path, entry);
      if (path && path.name.endsWith(".html") && Object.hasOwn(files, path.name))
        open(path.name + path.search + path.hash);
    }
    window.addEventListener("message", navigate);
    return () => window.removeEventListener("message", navigate);
  }, [files, entry]);
  if (!src) return <Notice error="Не удалось открыть страницу макета" />;
  return (
    <iframe
      ref={iframe}
      key={entry}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; fullscreen 'none'"
      srcDoc={src}
    />
  );
}

function Canvas({
  item,
  version,
  start,
  reset,
}: {
  item: Mockup;
  version: Version;
  start: string;
  reset: number;
}) {
  const [attempt, retry] = useState(0);
  const { data, error } = useResource<Bundle>(
    "/api/mockups/" + item.id + "/v/" + version.number + "/bundle",
    attempt,
  );
  if (!data) return <Notice error={error} retry={() => retry((n) => n + 1)} />;
  return (
    <Prototype
      key={version.number + ":" + start + ":" + reset}
      files={data}
      start={start}
      title={item.title}
    />
  );
}

function Share({ href }: { href: string }) {
  const [message, setMessage] = useState<"ok" | "manual">();
  const url = new URL(href, location.origin).href;
  useEffect(() => {
    if (message !== "ok") return;
    const timer = setTimeout(() => setMessage(undefined), 1800);
    return () => clearTimeout(timer);
  }, [message]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("ok");
    } catch {
      setMessage("manual");
    }
  }
  return (
    <div className="relative">
      <button className="button" onClick={copy} aria-live="polite">
        {message === "ok" ? <Check /> : <Copy />}
        {message === "ok" ? "Готово" : "Ссылка"}
      </button>
      {message === "manual" && (
        <div className="copy-box">
          <input
            readOnly
            aria-label="Ссылка на вариант"
            value={url}
            autoFocus
            onFocus={(e) => e.target.select()}
          />
          <button className="icon" aria-label="Закрыть ссылку" onClick={() => setMessage(undefined)}>
            <X />
          </button>
        </div>
      )}
    </div>
  );
}

type ViewerProps = { id: string; number?: number; query: URLSearchParams; navigate: (path: string) => void };
type Panel = "screens" | "versions";
const sizes = [
  [0, "Вся ширина", Monitor],
  [390, "390 px", Smartphone],
  [768, "768 px", Tablet],
] as const;

export function Viewer({ id, number, query, navigate }: ViewerProps) {
  const [refresh, reload] = useState(0);
  const [reset, restart] = useState(0);
  const [panel, setPanel] = useState<Panel>();
  const [hidden, hide] = useState(false);
  const [hint, explain] = useState(false);
  const [available, setAvailable] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const { data: item, error } = useResource<Mockup>("/api/mockups/" + id, refresh, "live");
  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, [item, number]);
  useEffect(() => {
    function close(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setPanel(undefined);
        hide(false);
        explain(false);
      }
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) reload((n) => n + 1);
    }
    window.addEventListener("keydown", close);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  if (!item)
    return (
      <div className="notice">
        <Notice error={error} retry={() => reload((n) => n + 1)} />
        {error && (
          <a className="button" href="/">
            В библиотеку
          </a>
        )}
      </div>
    );
  const back = "/?project=" + encodeURIComponent(projectKey(item.project));
  const version = selectVersion(item, number);
  if (!version)
    return (
      <main className="notice">
        <h1>Вариант v{number} удалён или недоступен</h1>
        <a className="button" href={"/m/" + id}>
          К текущему макету
        </a>
        <a href={back}>К проекту</a>
      </main>
    );
  const { screen, state, width } = selection(version, query);
  const screens = version.meta.screens;
  const variants = item.versions.filter((v) => v.number !== item.main);
  const compare = item.versions.length > 1;
  const base = item.versions.find((v) => v.number === item.main);
  const link = versionLink(id, version, query);
  function change(v: Version, changes: Record<string, string> = {}) {
    const params = new URLSearchParams(query);
    for (const [key, value] of Object.entries(changes)) params.set(key, value);
    setPanel(undefined);
    navigate(versionLink(id, v, params));
  }
  const row = (v: Version) => (
    <button key={v.number} aria-pressed={version.number === v.number} onClick={() => change(v)}>
      <b>v{v.number}</b>
      <span>{v.label}</span>
    </button>
  );
  const toggle = (name: Panel) => {
    hide(false);
    setPanel(panel === name ? undefined : name);
  };
  return (
    <main className="viewer" data-hidden={hidden}>
      <header className="bar">
        <a href={back} aria-label="К проекту" className="back">
          <ArrowLeft />
          <Mark />
          <span>Mockups</span>
        </a>
        <ChevronRight className="crumb" />
        <a className="crumb truncate" href={back}>
          {item.project.name}
        </a>
        <ChevronRight className="crumb" />
        <h1 className="truncate">{item.title}</h1>
        <span className="badge">
          {item.main === version.number ? "Основная" : "Вариант"} v{version.number}
        </span>
        <div className="grow" />
        {version.meta.hint && (
          <button
            className="icon"
            title="Подсказка агента"
            aria-label="Подсказка агента"
            aria-expanded={hint}
            onClick={() => explain(!hint)}
          >
            <CircleHelp />
          </button>
        )}
        <Share key={link} href={link} />
      </header>
      {hint && version.meta.hint && (
        <aside className="hint">
          <b>Подсказка агента</b>
          <p>{version.meta.hint}</p>
        </aside>
      )}
      <div className="workbench">
        {panel && (
          <button aria-label="Закрыть панель" className="shade" onClick={() => setPanel(undefined)} />
        )}
        {screens.length > 1 && (
          <aside className="panel" data-open={panel === "screens"}>
            <h2 className="section-title">Экраны</h2>
            {screens.map((s) => (
              <button
                key={s.id}
                aria-pressed={screen === s}
                onClick={() => change(version, { screen: s.id, state: "" })}
              >
                {s.title}
              </button>
            ))}
          </aside>
        )}
        <section className="viewer-body" aria-label="Просмотр макета">
          <div className="toolbar">
            {screens.length > 1 && (
              <button className="icon compact" aria-label="Экраны" onClick={() => toggle("screens")}>
                <PanelLeft />
              </button>
            )}
            {compare && (
              <button className="icon compact" aria-label="Варианты" onClick={() => toggle("versions")}>
                <Layers />
              </button>
            )}
            <div className="toggle" role="group" aria-label="Ширина">
              {sizes.map(([size, name, Icon]) => (
                <button
                  key={size}
                  title={name}
                  aria-label={name}
                  aria-pressed={width === size}
                  onClick={() => change(version, { width: String(size) })}
                >
                  <Icon />
                  <span>{name}</span>
                </button>
              ))}
            </div>
            <button
              className="icon"
              title="Сбросить"
              aria-label="Сбросить"
              onClick={() => restart(reset + 1)}
            >
              <RotateCcw />
            </button>
            <button
              className="icon"
              title="Развернуть макет"
              aria-label="Развернуть макет"
              aria-pressed={hidden}
              onClick={() => hide(!hidden)}
            >
              {hidden ? <Minimize /> : <Maximize />}
            </button>
          </div>
          <div className="stage" ref={stage}>
            <div
              className="sheet"
              style={{
                width: width || "100%",
                zoom: available && width ? Math.min(1, available / width) : 1,
              }}
            >
              <Canvas item={item} version={version} start={state?.path ?? screen.path} reset={reset} />
            </div>
          </div>
          {screen.states.length > 0 && (
            <footer>
              <span>Состояние</span>
              {screen.states.map((s) => (
                <button
                  key={s.id}
                  aria-pressed={s === state}
                  onClick={() => change(version, { state: s.id })}
                >
                  {s.title}
                </button>
              ))}
            </footer>
          )}
        </section>
        {compare && (
          <aside className="panel right" data-open={panel === "versions"}>
            {base && (
              <>
                <h2 className="section-title">Основная</h2>
                {row(base)}
              </>
            )}
            <h2 className="section-title">Варианты</h2>
            {variants.map(row)}
          </aside>
        )}
      </div>
    </main>
  );
}
