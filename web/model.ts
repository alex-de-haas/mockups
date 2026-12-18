export type Project = { appId: string; installationId: string | null; name: string; iconUrl: string | null };
export type Card = {
  id: string;
  title: string;
  project: Project;
  screens: string[];
  number: number;
  cover: boolean;
  variants: number;
  small: boolean;
};
export type Catalog = { owner: string; projects: Project[] | null; items: Card[] };
export type Entry = { id: string; title: string; path: string };
export type Screen = Entry & { states: Entry[] };
export type Version = {
  number: number;
  label: string;
  meta: { screens: Screen[]; hint?: string | null; cover?: string | null };
};
export type Mockup = {
  id: string;
  title: string;
  project: Project;
  revision: number;
  main: number | null;
  versions: Version[];
};
export type Bundle = Record<string, string>;

export const common: Project = { appId: "common", name: "Общее", installationId: null, iconUrl: null };
export const projectKey = (p: Project) => [p.appId, p.installationId].filter(Boolean).join("@");

export function selectVersion(item: Mockup, number?: number) {
  return item.versions.find((v) => v.number === (number ?? item.main ?? item.versions.at(-1)?.number));
}

export function selection(version: Version, query: URLSearchParams) {
  const screen = version.meta.screens.find((s) => s.id === query.get("screen")) ?? version.meta.screens[0];
  const state =
    screen.states.find((s) => s.id === (query.get("state") ?? query.get("initial"))) ?? screen.states[0];
  const width = Number(query.get("width"));
  return { screen, state, width: width === 390 || width === 768 ? width : 0 };
}

export function versionLink(id: string, version: Version, query: URLSearchParams) {
  const { screen, state, width } = selection(version, query);
  const params = new URLSearchParams();
  if (version.meta.screens.length > 1 || state) params.set("screen", screen.id);
  if (state) params.set("state", state.id);
  if (width) params.set("width", String(width));
  return "/m/" + id + "/v/" + version.number + (params.size ? "?" + params : "");
}

export function localPath(path: string, from = "index.html") {
  try {
    const url = new URL(path, new URL(from, "https://mockup.invalid/"));
    if (url.origin !== "https://mockup.invalid" || url.protocol !== "https:") return;
    return { name: decodeURIComponent(url.pathname.slice(1)), search: url.search, hash: url.hash };
  } catch {
    return;
  }
}

export function variantsLabel(n: number) {
  const suffix = n % 100;
  const last = n % 10;
  return (
    n +
    " " +
    (suffix >= 11 && suffix <= 14
      ? "вариантов"
      : last === 1
        ? "вариант"
        : last >= 2 && last <= 4
          ? "варианта"
          : "вариантов")
  );
}
