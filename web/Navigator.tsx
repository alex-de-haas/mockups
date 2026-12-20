import { useEffect, useRef, useState, type MouseEvent } from "react";
import {
  Box,
  Boxes,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  LayoutGrid,
  Layers,
  ListFilter,
  Monitor,
  Moon,
  PanelLeft,
  PanelTop,
  RefreshCw,
  Sun,
  X,
} from "lucide-react";
import { Dialog, IconButton, Popup, SearchField } from "./controls";
import { filterGroups, projectKey, projectLink, variantsLabel, type Group, type Project } from "./model";
import icon from "../assets/icon.svg";
import license from "./fonts/OFL.txt?url";

export function preference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function savePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Optional inside a restricted iframe. */
  }
}

const themes = [
  ["auto", "Как в системе", Monitor],
  ["light", "Светлая", Sun],
  ["dark", "Тёмная", Moon],
] as const;

export function useTheme() {
  const [theme, setTheme] = useState(() => {
    const saved = preference("mockups.theme");
    return themes.find(([id]) => id === saved)?.[0] ?? "auto";
  });
  const control = (
    <Popup
      label="Тема"
      className="button"
      trigger={
        <>
          <Sun className="sun" />
          <Moon className="moon" />
          Тема
        </>
      }
    >
      {themes.map(([id, name, Icon]) => (
        <button
          key={id}
          className="option"
          aria-current={theme === id}
          onClick={() => {
            setTheme(id);
            savePreference("mockups.theme", id);
          }}
        >
          <Icon />
          <span className="flex-1">{name}</span>
          {theme === id && <Check />}
        </button>
      ))}
    </Popup>
  );
  return { theme, control };
}

function ProjectIcon({ project }: { project: Project }) {
  const [broken, setBroken] = useState<string>();
  if (project.appId === "common") return <Boxes />;
  const src = project.appId === "haas.mockups" ? icon : project.iconUrl;
  return src && broken !== src ? (
    <img alt="" className="logo" src={src} onError={() => setBroken(src)} />
  ) : (
    <Box className="logo" />
  );
}

export function follow(event: MouseEvent<HTMLAnchorElement>, navigate: (href: string) => void) {
  if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
  event.preventDefault();
  navigate(event.currentTarget.href);
}

type NavigatorProps = {
  themeControl: React.ReactNode;
  groups: Group[];
  active: string;
  cardId?: string;
  error?: string;
  mobile: boolean;
  onClose: () => void;
  onRetry: () => void;
  navigate: (path: string) => void;
};

export function Navigator({
  themeControl,
  groups,
  active,
  cardId,
  error,
  mobile,
  onClose,
  onRetry,
  navigate,
}: NavigatorProps) {
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [help, setHelp] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const matches = filterGroups(groups, query, only);
  const shared = matches.find((g) => g.project.appId === "common");
  const projects = matches.filter((g) => g !== shared);

  useEffect(() => {
    setCollapsed(false);
    setProjectsOpen(true);
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [active, cardId]);

  function renderProject({ project, cards }: Group) {
    const key = projectKey(project);
    const expanded = !!cards.length && (!!query.trim() || (active === key && !collapsed));
    const label = project.appId === "common" ? "shared" : "project";
    function select() {
      if (active === key && !query.trim() && cards.length) {
        setCollapsed(!collapsed);
        return;
      }
      setQuery("");
      setCollapsed(false);
      navigate(cards.length ? "/m/" + cards[0].id : projectLink(key));
    }
    return (
      <section key={key} className={label}>
        <button
          className="option project-row"
          title={project.name}
          onClick={select}
          aria-expanded={cards.length ? expanded : undefined}
          aria-current={active === key && !expanded ? "page" : undefined}
        >
          {expanded ? <ChevronDown className="caret" /> : <ChevronRight className="caret" />}
          <ProjectIcon project={project} />
          <span className="flex-1 truncate">{project.name}</span>
          <span className="count">{cards.length || ""}</span>
        </button>
        {expanded &&
          cards.map((card) => (
            <a
              key={card.id}
              href={"/m/" + card.id}
              title={card.title}
              className="option nested"
              aria-current={cardId === card.id ? "page" : undefined}
              onClick={(e) => follow(e, navigate)}
            >
              <PanelTop />
              <span className="flex-1 truncate">{card.title}</span>
              {card.variants > 0 && (
                <span className="count" title={variantsLabel(card.variants)}>
                  <Layers />
                  {card.variants}
                </span>
              )}
            </a>
          ))}
      </section>
    );
  }
  return (
    <aside aria-label="Библиотека">
      <div className="bar brand">
        <img src={icon} width="32" height="32" alt="" />
        <span className="flex-1">Mockups</span>
        <IconButton label={mobile ? "Закрыть меню" : "Свернуть меню"} onClick={onClose}>
          {mobile ? <X /> : <PanelLeft />}
        </IconButton>
      </div>
      <div className="nav-tools">
        <SearchField
          label="Найти макет"
          value={query}
          onChange={(v) => {
            setQuery(v);
            setProjectsOpen(true);
          }}
        />
        <IconButton
          label="Только с макетами"
          className="outline-button"
          aria-pressed={only}
          onClick={() => {
            setOnly(!only);
            setProjectsOpen(true);
          }}
        >
          <ListFilter />
        </IconButton>
      </div>
      <nav ref={nav} aria-label="Проекты">
        {shared && renderProject(shared)}
        <button
          className="subhead"
          aria-expanded={projectsOpen}
          onClick={() => setProjectsOpen(!projectsOpen)}
        >
          {projectsOpen ? <ChevronDown /> : <ChevronRight />}
          <span className="flex-1">Проекты</span>
          <span className="count">{projects.length || ""}</span>
        </button>
        {projectsOpen && projects.map(renderProject)}
        {projectsOpen && !projects.length && !error && groups.length > 0 && (
          <p className="nav-message" role="status">
            Нет подходящих проектов
          </p>
        )}
        {!groups.length && !error && (
          <p className="nav-message" role="status">
            Загружаем проекты…
          </p>
        )}
        {error && (
          <div className="nav-message" role="alert">
            {error}
            <button className="button" onClick={onRetry}>
              <RefreshCw />
              Повторить
            </button>
          </div>
        )}
      </nav>
      <footer>
        {themeControl}
        <a
          className="icon ml-auto"
          href={projectLink(active)}
          aria-label="Галерея проекта"
          title="Галерея проекта"
          onClick={(e) => follow(e, navigate)}
        >
          <LayoutGrid />
        </a>
        <IconButton label="О Mockups" onClick={() => setHelp(true)}>
          <CircleHelp />
        </IconButton>
      </footer>
      {help && (
        <Dialog title="О Mockups" onClose={() => setHelp(false)}>
          <header className="bar">
            <h2 className="flex-1">О Mockups</h2>
            <IconButton label="Закрыть" onClick={() => setHelp(false)}>
              <X />
            </IconButton>
          </header>
          <div className="dialog-body">
            <p>
              Выберите макет слева или найдите его по проекту, названию или экрану. В «Общем» собраны макеты
              для нескольких приложений.
            </p>
            <p>
              Для сравнения вариантов нажмите на номер версии. Обсудите правки и подтвердите выбор в чате с
              агентом.
            </p>
            <p>
              Esc закрывает меню или возвращает панели. Ссылка сохраняет версию, экран, начальное состояние и
              ширину.
            </p>
            <a href={license} target="_blank" rel="noreferrer">
              IBM Plex Sans · SIL Open Font License
            </a>
          </div>
        </Dialog>
      )}
    </aside>
  );
}
