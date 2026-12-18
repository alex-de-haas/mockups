import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AppIdentityBridge } from "@hosty-sdk/app/react";
import { appFetch } from "@hosty-sdk/app/browser-auth";
import "./style.css";

type Catalog = { group: string; items: { id: string; title: string; description: string }[] };
type Phase = "offline" | "connecting" | "online";
const states = {
  offline: { label: "Нет связи", title: "Связь прервана", text: "Сервер не отвечает. Проверьте подключение к интернету." },
  connecting: { label: "Подключение", title: "Подключаемся…", text: "Проверяем связь с сервером. Подождите пару секунд." },
  online: { label: "На связи", title: "Связь восстановлена", text: "Сервер снова доступен. Можно продолжить работу." },
};

function ConnectionArt({ phase }: { phase: Phase }) {
  return <svg className="art" viewBox="0 0 220 108" aria-hidden="true" fill="none" stroke="currentColor"
    strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="110" cy="54" r="52" stroke="none" fill="var(--wash)" />
    <g className="socket">
      <path d="M5 74h11c19 0 13-27 31-27h13" />
      <path d="M55 39h10v16H55z" fill="#fff" />
      <path d="M79 29h7v36h-7a17 17 0 0 1-17-17v-2a17 17 0 0 1 17-17Z" fill="#fff"/>
      <rect x="81" y="26" width="9" height="42" rx="4" fill="var(--accent)" />
      <path d="M72 40q-3 3-3 8"/>
    </g>
    <g className="plug">
      <path d="M215 34h-11c-19 0-13 27-31 27h-13" />
      <path d="M165 53h-10v16h10zM135 50h-17a4 4 0 0 0 0 8h17zM135 65h-17a4 4 0 0 0 0 8h17z" fill="#fff"/>
      <path d="M139 43h-7v36h7a17 17 0 0 0 17-17v-2a17 17 0 0 0-17-17Z" fill="#fff" />
      <rect x="128" y="40" width="9" height="42" rx="4" fill="var(--accent)" />
      <path d="M146 54q3 3 3 8" />
    </g>
    {phase === "online"
      ? <path d="m101 20 6 6 12-13" stroke="#137358" strokeWidth="4"/>
      : <path d="m103 32 5-12m7 18 10-7m-17 49-6 10m-3-18-8 7" stroke="var(--accent)" strokeWidth="3.5"/>}
  </svg>;
}

function ConnectionDemo() {
  const [phase, setPhase] = useState<Phase>("offline");
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    if (!retrying) return;
    const timer = window.setTimeout(() => {
      setPhase("online");
      setRetrying(false);
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [retrying]);

  function select(next: Phase) {
    setRetrying(false);
    setPhase(next);
  }
  function retry() {
    setPhase("connecting");
    setRetrying(true);
  }

  return <>
    <div className="stage">
      <article className="card" data-phase={phase}>
        <ConnectionArt phase={phase} />
        <div aria-live="polite">
          <h2>{states[phase].title}</h2>
          <p>{states[phase].text}</p>
        </div>
        <button className="action" disabled={phase === "connecting"}
          onClick={phase === "online" ? () => select("offline") : retry}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 11a9 9 0 1 1 2.4 7M3 4v7h7"/>
          </svg>
          {phase === "online" ? "Начать заново" : phase === "connecting" ? "Подключение…" : "Повторить попытку"}
        </button>
      </article>
    </div>
    <footer>
      <span>Состояние</span>
      <div className="states" role="group" aria-label="Состояние карточки">
        {(Object.keys(states) as Phase[]).map(key =>
          <button key={key} data-phase={key} aria-pressed={key === phase} onClick={() => select(key)}>
            <i aria-hidden="true"/>{states[key].label}
          </button>)}
      </div>
    </footer>
  </>;
}

function Viewer({ catalog }: { catalog: Catalog }) {
  const [mobile, setMobile] = useState(false);
  const item = catalog.items.find(entry => entry.id === "connection");
  if (!item) return <p className="notice">В этом разделе пока нет макетов.</p>;
  return <main>
    <header>
      <svg width="34" height="34" viewBox="0 0 34 34" fill="none" aria-hidden="true">
        <rect width="34" height="34" rx="10" fill="#232520"/>
        <path d="M8 11v13l7-6v6l10-8V9l-7 6V9l-7 5v-3z" fill="#ff8754"/>
      </svg>
      <strong>Mockups</strong>
      <span className="separator" aria-hidden="true">/</span>
      <span>{catalog.group}</span>
    </header>
    <section aria-label="Просмотр макета">
      <div className="tools">
        <div><h1>{item.title}</h1><p>{item.description}</p></div>
        <div className="switch" role="group" aria-label="Ширина макета">
          <button aria-pressed={!mobile} aria-label="На всю ширину" title="На всю ширину" onClick={() => setMobile(false)}>
            <svg viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="13" rx="2" /><path d="M8 21h8m-4-4v4"/></svg>
          </button>
          <button aria-pressed={mobile} aria-label="Телефон" title="Телефон, 390 пикселей" onClick={() => setMobile(true)}>
            <svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18.5h2"/></svg>
          </button>
        </div>
      </div>
      <div className={mobile ? "preview mobile" : "preview"}>
        <ConnectionDemo />
      </div>
    </section>
  </main>;
}

function App() {
  const [catalog, setCatalog] = useState<Catalog>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    appFetch("/api/catalog", { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const data: Catalog = await response.json();
      if (!controller.signal.aborted) setCatalog(data);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);
  if (failed) return <div className="notice" role="alert">Не удалось загрузить каталог.
    <button className="action" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Попробовать снова</button>
  </div>;
  return catalog ? <Viewer catalog={catalog} /> : <p className="notice" role="status">Загружаем макеты…</p>;
}

createRoot(document.getElementById("root")!).render(<AppIdentityBridge><App /></AppIdentityBridge>);
