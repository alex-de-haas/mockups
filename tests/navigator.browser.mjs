import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright-core";
import { build } from "vite";
import { common } from "../web/model.ts";

const app = { name: "Лаборатория", appId: "test.lab", installationId: null };
const empty = { name: "Пустой", appId: "test.empty", installationId: null };
const screens = [
  { id: "home", title: "Начало", path: "index.html", states: [] },
  {
    id: "file",
    title: "Документ",
    path: "index.html",
    states: [
      { id: "read", title: "Чтение", path: "index.html?read" },
      { id: "edit", title: "Правка", path: "index.html?edit" },
    ],
  },
];
const versions = [
  { number: 3, label: "Исходная", meta: { screens, hint: "Нажмите кнопку" } },
  { number: 5, label: "С изменениями", meta: { screens } },
];
const items = [
  { id: "first", title: "Пример", project: common, screens: ["Начало", "Документ"], number: 3, variants: 1 },
  { id: "second", title: "Другой", project: app, screens: ["Начало"], number: 5, variants: 1 },
];
const html = `<button onclick="this.textContent='clicked'">click</button>
<script>document.body.dataset.state = window.mockup.search;</script>`;
const files = { "index.html": Buffer.from(html).toString("base64") };
const example = {
  "index.html": readFileSync(new URL("../example/index.html", import.meta.url)).toString("base64"),
};

test("navigator with the production UI and simulated catalog responses", async (t) => {
  const result = await build({ logLevel: "error", build: { write: false } });
  const assets = (Array.isArray(result) ? result[0] : result).output;
  const browser = await chromium.launch({
    executablePath: process.env.MOCKUPS_BROWSER,
    chromiumSandbox: process.platform === "win32",
    channel: process.platform === "win32" ? "msedge" : "chrome",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1350, height: 805 } });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let offline = false;
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body) => route.fulfill({ json: body });
    if (pathname === "/api/auth/identity")
      return json({
        status: "active",
        recovery: { appId: "haas.mockups", corePublicOrigin: "https://core.test", appAuthProtocol: 2 },
      });
    if (pathname === "/api/catalog")
      return offline ? route.abort() : json({ owner: "test", projects: [app, empty], items });
    if (pathname.endsWith("/bundle")) return json(pathname.includes("/second/") ? example : files);
    if (pathname.startsWith("/api/mockups/")) {
      const item = items.find((item) => pathname.endsWith("/" + item.id));
      if (!item) return route.fulfill({ status: 404 });
      return json({
        ...item,
        main: item === items[0] ? 3 : null,
        versions: item === items[0] ? versions : versions.slice(1),
      });
    }
    const asset = assets.find(
      (entry) => entry.fileName === (pathname.startsWith("/assets/") ? pathname.slice(1) : "index.html"),
    );
    if (!asset) return route.abort();
    const types = {
      html: "text/html; charset=utf-8",
      js: "application/javascript",
      css: "text/css",
      woff2: "font/woff2",
      svg: "image/svg+xml",
    };
    return route.fulfill({
      contentType: types[asset.fileName.split(".").pop()],
      body:
        asset.type === "chunk"
          ? asset.code
          : typeof asset.source === "string"
            ? asset.source
            : Buffer.from(asset.source),
    });
  });
  const origin = "https://mockups.test";
  const button = (name) => page.getByRole("button", { name, exact: true });
  const frame = page.frameLocator("iframe[title='Пример']");
  const visible = (locator) => locator.waitFor({ state: "visible" });
  const click = (name) => button(name).click();
  async function checkLayout(width) {
    await page.setViewportSize({ width, height: 740 });
    await page.waitForFunction(
      () => document.querySelector("main")?.clientWidth === innerWidth || innerWidth > 900,
    );
    await page.waitForFunction(() => {
      const stage = document.querySelector(".stage");
      return stage.scrollWidth <= stage.clientWidth + 1;
    });
    const overflow = await page
      .locator("main, .bar:visible, .toolbar, .stage")
      .evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className));
    assert.deepEqual(overflow, [], "overflow at " + width);
  }
  await page.goto(origin);
  await visible(frame.getByRole("button"));
  assert.equal(page.url(), origin + "/m/first");
  await frame.getByRole("button").click();
  await click("Свернуть меню");
  await click("390 px");
  await click("Развернуть макет");
  await visible(frame.getByText("clicked"));
  await page.keyboard.press("Escape");
  await click("Открыть меню");
  await visible(frame.getByText("clicked"));
  await click("Основная v3 · Выбрать версию");
  await page.waitForSelector(".popup button:focus");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await visible(button("Вариант v5 · Выбрать версию"));
  await click("Выбрать экран · Начало");
  await click("Документ");
  await click("Состояние · Чтение");
  await click("Правка");
  assert.equal(page.url(), origin + "/m/first/v/5?screen=file&state=edit&width=390");
  await visible(frame.locator('body[data-state="?edit"]'));
  await page.goBack();
  await visible(frame.locator('body[data-state="?read"]'));
  await page.goForward();
  await visible(frame.locator('body[data-state="?edit"]'));

  for (const width of [1141, 960, 768, 540, 390, 320]) await checkLayout(width);
  await click("768 px");
  await page.waitForFunction(
    () =>
      document.querySelector(".sheet")?.offsetWidth === 768 &&
      document.querySelector(".stage").scrollWidth <= innerWidth + 1,
  );
  assert.equal(await frame.locator("body").evaluate(() => innerWidth), 768);
  await click("Сбросить макет");
  await visible(frame.locator('body[data-state=""]'));
  await click("Открыть меню");
  await click("Тема");
  await click("Тёмная");
  await page.waitForSelector("[data-theme=dark]");
  await click("Только с макетами");
  assert.equal(await page.getByText("Пустой").count(), 0);
  const search = page.getByRole("searchbox");
  await search.fill("докум");
  await visible(page.locator("nav a").filter({ hasText: "Пример" }));
  await search.fill("друг");
  await page.getByRole("link", { name: "Другой", exact: false }).click();
  const sample = page.frameLocator("iframe[title='Другой']");
  await visible(sample.getByText("Связь прервана"));
  await sample.getByRole("button").click();
  await visible(sample.getByText("Связь восстановлена"));
  assert.equal(await page.locator("dialog[open]").count(), 0);
  assert.equal(await page.locator(".tag").getAttribute("title"), "Вариант v5");
  await click("Открыть меню");
  assert.equal(await search.inputValue(), "друг");
  await click("Очистить поле");
  await click("О Mockups");
  await page.keyboard.press("Escape");
  await visible(search);
  await page.keyboard.press("Escape");
  await visible(button("Открыть меню"));
  await page.goto(origin + "/m/first/v/4");
  await visible(page.getByText(/Вариант v4 удалён/));
  await click("Открыть основную v3");
  await visible(button("Основная v3 · Выбрать версию"));
  await page.goto(origin + "/?project=test.empty");
  await visible(page.getByText("Пока нет макетов"));
  await page.getByText("Открыть «Общее»").click();
  await page.locator(".tile").click();
  await visible(frame.getByRole("button"));
  offline = true;
  await page.goto(origin + "/m/first/v/5?screen=file&state=edit&width=390");
  await visible(frame.locator('body[data-state="?edit"]'));
  await frame.getByRole("button").click();
  await click("Открыть меню");
  await visible(page.getByRole("alert"));
  offline = false;
  await click("Повторить");
  await visible(page.locator("nav a[aria-current=page]"));
  await page.keyboard.press("Escape");
  await visible(frame.getByText("clicked"));
  assert.deepEqual(errors, []);
});
