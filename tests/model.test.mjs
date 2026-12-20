import test from "node:test";
import assert from "node:assert/strict";
import {
  selectVersion,
  selection,
  versionLink,
  localPath,
  variantsLabel,
  groupCatalog,
  filterGroups,
  projectKey,
  projectLink,
  common,
} from "../web/model.ts";

const screens = [
  { id: "list", path: "index.html", states: [] },
  {
    id: "more",
    path: "more.html",
    states: [
      { id: "loaded", path: "more.html" },
      { id: "error", path: "more.html?failed=1" },
    ],
  },
];
const version = { number: 5, meta: { screens } };
const item = { main: 3, versions: [{ ...version, number: 3 }, version] };

const app = { appId: "test.editor", name: "Редактор", installationId: "current" };
const old = { ...app, installationId: "old", name: "Архив" };
const empty = { appId: "test.empty", name: "Пустой" };
const items = [
  { project: common, title: "Вход", screens: [] },
  { project: old, title: "Файл", screens: ["Экспорт"] },
  { project: { ...app, name: "Прежнее имя" }, title: "Документ", screens: ["Импорт"] },
  { project: app, title: "Панель", screens: [] },
];

test("the navigator separates installations, uses current names and retains saved cards offline", () => {
  const groups = groupCatalog({ projects: [empty, app], items });
  assert.deepEqual(
    groups.map((g) => g.project),
    [common, old, empty, app],
  );
  assert.deepEqual(
    groups.map((g) => g.cards.length),
    [1, 1, 0, 2],
  );
  assert.deepEqual(
    groupCatalog({ projects: null, items }).flatMap((g) => g.cards),
    items,
  );
  assert.equal(projectLink(projectKey(old)), "/?project=test.editor%40old");
});

test("filter matches a project, card or screen and can hide empty projects", () => {
  const groups = groupCatalog({ projects: [empty, app], items });
  assert.deepEqual(
    filterGroups(groups, "", true).map((g) => g.project),
    [common, old, app],
  );
  assert.deepEqual(filterGroups(groups, "  ИМПОРТ ", false)[0].cards, [items[2]]);
  assert.deepEqual(filterGroups(groups, "докум", false)[0].cards, [items[2]]);
  assert.deepEqual(filterGroups(groups, "редакт", false)[0].cards, items.slice(2));
  assert.deepEqual(filterGroups(groups, "unknown", false), []);
});

test("a permanent URL follows the main version, before approval it opens the last option", () => {
  assert.equal(selectVersion(item).number, 3);
  assert.equal(selectVersion({ ...item, main: null }), version);
  assert.equal(selectVersion(item, 4), undefined);
});

test("sharing after a login keeps screen, state and width and strips unrelated parameters", () => {
  const params = new URLSearchParams("width=390&screen=more&initial=error&token=secret");
  assert.equal(selection(version, params).state.path, "more.html?failed=1");
  assert.equal(versionLink("id", version, params), "/m/id/v/5?screen=more&state=error&width=390");
  assert.equal(
    versionLink("id", { ...version, meta: { screens: [screens[0]] } }, params),
    "/m/id/v/5?width=390",
  );
});

test("local files resolve against their current directory, unknown schemes and origins fail", () => {
  assert.deepEqual(localPath("../img/hero.png", "pages/second.html"), {
    name: "img/hero.png",
    hash: "",
    search: "",
  });
  for (const path of [
    "https://example.test/x",
    "//evil.test",
    "javascript:alert(1)",
    "data:text/html,test",
    "broken%xx",
  ])
    assert.equal(localPath(path), undefined, path);
});

test("variant count in Russian", () => {
  assert.deepEqual([1, 2, 5, 11, 14, 21].map(variantsLabel), [
    "1 вариант",
    "2 варианта",
    "5 вариантов",
    "11 вариантов",
    "14 вариантов",
    "21 вариант",
  ]);
});
