import { useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight, FolderOpen, Layers, RefreshCw, SearchX } from "lucide-react";
import { useCover, useResource } from "./api";
import { matchesCard, projectKey, variantsLabel, type Card, type Group, type Bundle } from "./model";
import { buildFrame } from "./frame";
import { IconButton, SearchField } from "./controls";
import { follow } from "./Navigator";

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

function Thumbnail({ item, navigate }: { item: Card; navigate: (href: string) => void }) {
  const path = "/api/mockups/" + item.id + "/v/" + item.number;
  const src = useCover(item.cover ? path + "/cover" : undefined);
  return (
    <a className="tile" href={"/m/" + item.id} onClick={(event) => follow(event, navigate)}>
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

export function Gallery({
  group,
  menu,
  navigate,
  onRefresh,
}: {
  group: Group;
  menu: ReactNode;
  navigate: (href: string) => void;
  onRefresh: () => void;
}) {
  const [query, setQuery] = useState("");
  const cards = group.cards.filter((card) => matchesCard(card, query));
  return (
    <>
      <header className="bar gallery-bar">
        {menu}
        <h1 className="flex-1 truncate">{group.project.name}</h1>
        {group.cards.length > 0 && (
          <SearchField label="Поиск макетов и экранов" value={query} onChange={setQuery} />
        )}
        <IconButton label="Обновить библиотеку" onClick={onRefresh}>
          <RefreshCw />
        </IconButton>
      </header>
      {cards.length > 0 ? (
        <div className="tiles">
          {cards.map((card) => (
            <Thumbnail key={card.id} item={card} navigate={navigate} />
          ))}
        </div>
      ) : query ? (
        <section role="status" className="notice">
          <SearchX />
          <h2>Ничего не найдено</h2>
          <p>Попробуйте другое название макета или экрана.</p>
          <button className="button" onClick={() => setQuery("")}>
            Сбросить поиск
          </button>
        </section>
      ) : (
        <section role="status" className="notice">
          <FolderOpen />
          <h2>Пока нет макетов</h2>
          <p>Попросите агента подготовить первый макет для проекта «{group.project.name}».</p>
          {projectKey(group.project) !== "common" && (
            <button className="button" onClick={() => navigate("/?project=common")}>
              Открыть «Общее»
            </button>
          )}
        </section>
      )}
    </>
  );
}
