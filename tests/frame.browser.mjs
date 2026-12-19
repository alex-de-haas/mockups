import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { build } from "vite";

test("prototype root attributes survive in both sandbox modes", async (t) => {
  const bundle = await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      lib: { entry: "web/frame.ts", name: "framesUnderTest", formats: ["iife"] },
    },
  });
  const browser = await chromium.launch({
    executablePath: process.env.MOCKUPS_BROWSER,
    chromiumSandbox: process.platform === "win32",
    channel: process.platform === "win32" ? "msedge" : "chrome",
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const network = [];
  await page.route("**/*", (route) => {
    if (route.request().url() === "https://mockups.test/") {
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
    }
    network.push(route.request().url());
    return route.abort();
  });
  await page.goto("https://mockups.test/");
  const result = Array.isArray(bundle) ? bundle[0] : bundle;
  await page.addScriptTag({ content: result.output[0].code });

  for (const preview of [true, false]) {
    await t.test(preview ? "static preview" : "interactive frame", async () => {
      await page.evaluate((preview) => {
        const html = `<!doctype html><html class="dark" dir="rtl" lang="ar" data-theme="a&amp;b">
          <head><style>.dark .panel { color: rgb(1, 2, 3) }</style></head>
          <body><p class="panel">Hello</p><img src="https://example.invalid/pixel">
          <script>document.body.dataset.ready = window.mockup.search;</script></body></html>`;
        const frame = document.createElement("iframe");
        frame.setAttribute("sandbox", preview ? "" : "allow-scripts");
        frame.srcdoc = window.framesUnderTest.buildFrame(
          { "index.html": btoa(html) },
          "index.html?q",
          preview,
        );
        return new Promise((resolve) => {
          frame.onload = () => resolve();
          document.body.replaceChildren(frame);
        });
      }, preview);
      const state = await page
        .frameLocator("iframe")
        .locator(".panel")
        .evaluate((panel) => ({
          color: getComputedStyle(panel).color,
          direction: getComputedStyle(panel).direction,
          language: document.documentElement.lang,
          theme: document.documentElement.dataset.theme,
          ready: document.body.dataset.ready ?? null,
          hasScripts: document.scripts.length > 0,
        }));
      assert.deepEqual(state, {
        color: "rgb(1, 2, 3)",
        direction: "rtl",
        language: "ar",
        theme: "a&b",
        ready: preview ? null : "?q",
        hasScripts: !preview,
      });
    });
  }
  assert.deepEqual(network, []);
});
