import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  Lightbulb,
  Link2,
  Maximize2,
  Minimize2,
  Monitor,
  PanelTop,
  RotateCcw,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import { useResource } from "./api";
import { Dialog, IconButton, Notice, Popup } from "./controls";
import { buildFrame } from "./frame";
import { localPath, selection, versionLink, type Bundle, type Mockup, type Version } from "./model";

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
    <>
      <button
        className="button outline-button link"
        onClick={copy}
        aria-live="polite"
        title="Ссылка на текущий вариант"
        aria-label={message === "ok" ? "Ссылка скопирована" : "Ссылка на текущий вариант"}
      >
        {message === "ok" ? <Check /> : <Link2 />}
        <span>{message === "ok" ? "Готово" : "Ссылка"}</span>
      </button>
      {message === "manual" && (
        <Dialog title="Ссылка на вариант" onClose={() => setMessage(undefined)}>
          <header className="bar">
            <h2 className="flex-1">Ссылка на вариант</h2>
            <IconButton label="Закрыть ссылку" onClick={() => setMessage(undefined)}>
              <X />
            </IconButton>
          </header>
          <div className="dialog-body">
            <p>Скопируйте ссылку вручную.</p>
            <input
              className="search"
              readOnly
              aria-label="Ссылка на вариант"
              value={url}
              ref={(field) => {
                if (field) requestAnimationFrame(() => field.select());
              }}
              onFocus={(e) => e.currentTarget.select()}
            />
          </div>
        </Dialog>
      )}
    </>
  );
}

const sizes = [
  [0, "Вся ширина", Monitor],
  [768, "768 px", Tablet],
  [390, "390 px", Smartphone],
] as const;

type ViewerProps = {
  item: Mockup;
  version: Version;
  query: URLSearchParams;
  menu: ReactNode;
  expanded: boolean;
  onExpand: () => void;
  navigate: (path: string) => void;
};

export function Viewer({ item, version, query, menu, expanded, onExpand, navigate }: ViewerProps) {
  const [reset, restart] = useState(0);
  const [available, setAvailable] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, []);
  const { screen, state, width } = selection(version, query);
  const screens = version.meta.screens;
  const variants = item.versions.filter((v) => v.number !== item.main);
  const base = item.versions.find((v) => v.number === item.main);
  const link = versionLink(item.id, version, query);
  const kind = item.main === version.number ? "Основная" : "Вариант";
  const title = (
    <>
      <span className="kind">{kind} </span>v{version.number}
    </>
  );
  function change(v: Version, changes: Record<string, string> = {}) {
    const params = new URLSearchParams(query);
    for (const [key, value] of Object.entries(changes)) params.set(key, value);
    navigate(versionLink(item.id, v, params));
  }
  const row = (v: Version) => (
    <button className="option" key={v.number} aria-current={version === v} onClick={() => change(v)}>
      <b>v{v.number}</b>
      <span className="flex-1">{v.label}</span>
      {version === v && <Check />}
    </button>
  );
  return (
    <>
      {!expanded && (
        <header className="bar view-bar">
          {menu}
          <span className="crumb truncate">{item.project.name}</span>
          <ChevronRight className="crumb" />
          <h1 className="truncate flex-1" title={item.title}>
            {item.title}
          </h1>
          {item.versions.length > 1 ? (
            <Popup
              className="pick"
              label={kind + " v" + version.number + " · Выбрать версию"}
              trigger={
                <>
                  <Layers />
                  <span>{title}</span>
                  <ChevronDown />
                </>
              }
            >
              {base && (
                <>
                  <h2 className="subhead">Основная</h2>
                  {row(base)}
                </>
              )}
              <h2 className="subhead">Варианты</h2>
              {variants.map(row)}
            </Popup>
          ) : (
            <span className="tag" title={kind + " v" + version.number}>
              {title}
            </span>
          )}
          {version.meta.hint && (
            <Popup label="Подсказка агента" className="icon" trigger={<Lightbulb />}>
              <h2 className="subhead">Подсказка агента</h2>
              <p>{version.meta.hint}</p>
            </Popup>
          )}
          <Share key={link} href={link} />
        </header>
      )}
      <div className="toolbar">
        {!expanded && screens.length > 1 && (
          <Popup
            label={"Выбрать экран · " + screen.title}
            className="pick screen"
            trigger={
              <>
                <PanelTop />
                <span className="truncate">{screen.title}</span>
                <ChevronDown />
              </>
            }
          >
            <h2 className="subhead">Экраны</h2>
            {screens.map((s) => (
              <button
                key={s.id}
                className="option"
                aria-current={screen === s}
                onClick={() => change(version, { screen: s.id, state: "" })}
              >
                <PanelTop />
                <span className="flex-1">{s.title}</span>
                {screen === s && <Check />}
              </button>
            ))}
          </Popup>
        )}
        {!expanded && state && (
          <Popup
            label={"Состояние · " + state.title}
            className="pick state"
            trigger={
              <>
                <Layers />
                <span className="truncate">{state.title}</span>
                <ChevronDown />
              </>
            }
          >
            <h2 className="subhead">Состояние</h2>
            {screen.states.map((s) => (
              <button
                key={s.id}
                className="option"
                aria-current={s === state}
                onClick={() => change(version, { state: s.id })}
              >
                <span className="flex-1">{s.title}</span>
                {s === state && <Check />}
              </button>
            ))}
          </Popup>
        )}
        <div className="sizes" role="group" aria-label="Ширина макета">
          {sizes.map(([size, name, Icon]) => (
            <button
              key={size}
              className="button"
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
        <div className="separator" />
        <IconButton
          label="Сбросить макет"
          onClick={() => {
            restart((n) => n + 1);
            change(version, { screen: "", state: "" });
          }}
        >
          <RotateCcw />
        </IconButton>
        <IconButton
          label={expanded ? "Вернуть панели" : "Развернуть макет"}
          aria-pressed={expanded}
          onClick={onExpand}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </IconButton>
      </div>
      <div className="stage" ref={stage}>
        <div
          className="sheet"
          style={{ width: width || "100%", zoom: available && width ? Math.min(1, available / width) : 1 }}
        >
          <Canvas item={item} version={version} start={state?.path ?? screen.path} reset={reset} />
        </div>
      </div>
    </>
  );
}
