import { localPath, type Bundle } from "./model";

// No prototype URL is served by the application. Resolve local resources in a
// detached, browsing-context-free document before handing it to the sandbox.
const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline' data:",
  "style-src 'unsafe-inline' data:",
  "img-src data:",
  "font-src data:",
  "media-src data:",
  "connect-src 'none'",
  "worker-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");
const types: Record<string, string> = {
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  json: "application/json",
};

export function buildFrame(files: Bundle, entry: string, staticPreview = false) {
  const page = localPath(entry);
  if (!page || !Object.hasOwn(files, page.name) || !page.name.endsWith(".html")) throw Error("Нет страницы");
  const decode = (name: string) =>
    new TextDecoder().decode(Uint8Array.from(atob(files[name]), (c) => c.charCodeAt(0)));
  const resource = (path: string, from = page.name) => {
    if (/^(data:|#)/i.test(path)) return path;
    const target = localPath(path, from);
    if (!target || !Object.hasOwn(files, target.name)) return "data:,";
    const mime = types[target.name.split(".").at(-1)!];
    return mime ? "data:" + mime + ";base64," + files[target.name] + target.hash : "data:,";
  };
  const css = (text: string, from = page.name) =>
    text.replace(
      /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
      (_, _quote, path) => "url(" + JSON.stringify(resource(path.trim(), from)) + ")",
    );
  const doc = document.implementation.createHTMLDocument("");
  doc.documentElement.innerHTML = decode(page.name);
  doc.querySelectorAll("base,meta[http-equiv],iframe,frame,object,embed").forEach((node) => node.remove());
  for (const link of doc.querySelectorAll("link")) {
    const target = localPath(link.getAttribute("href") ?? "", page.name);
    if (link.rel === "stylesheet" && target?.name.endsWith(".css") && Object.hasOwn(files, target.name)) {
      link.setAttribute(
        "href",
        "data:text/css;charset=utf-8," + encodeURIComponent(css(decode(target.name), target.name)),
      );
    } else link.remove();
  }
  for (const node of doc.querySelectorAll("style")) node.textContent = css(node.textContent ?? "");
  for (const node of doc.querySelectorAll("[style]"))
    node.setAttribute("style", css(node.getAttribute("style")!));
  for (const attr of ["src", "poster"]) {
    for (const node of doc.querySelectorAll("[" + attr + "]"))
      node.setAttribute(attr, resource(node.getAttribute(attr)!));
  }
  for (const node of doc.querySelectorAll("[srcset]")) node.removeAttribute("srcset");
  if (staticPreview) {
    doc.querySelectorAll("script").forEach((s) => s.remove());
    return (
      '<!doctype html><meta http-equiv="Content-Security-Policy" content="' +
      policy.replace("script-src 'unsafe-inline' data:", "script-src 'none'") +
      '">' +
      doc.head.innerHTML +
      doc.body.outerHTML
    );
  }
  const data = Object.fromEntries(
    Object.keys(files)
      .filter((name) => name.endsWith(".json"))
      .map((name) => [name, decode(name)]),
  );
  const options = JSON.stringify({ ...page, data }).replaceAll("<", "\\u003c");
  const bridge = `
    for (const key of ["RTCPeerConnection","webkitRTCPeerConnection","RTCIceGatherer","WebTransport"]) {
      Object.defineProperty(window,key,{value:undefined,writable:false,configurable:false});
    }
    const navigateToPage = path => parent.postMessage({kind:"mockups.page",path},"*");
    window.mockup = Object.freeze({...${options},navigate:navigateToPage});
    document.addEventListener("click", event => {
      const link = event.target.closest?.("a[href],area[href]");
      if (!link) return;
      const path = link.getAttribute("href");
      if (path?.startsWith("#")) return;
      event.preventDefault();
      navigateToPage(path);
    },true);
  `;
  return (
    '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><meta name="referrer" content="no-referrer"><script>{' +
    bridge +
    "}</script>" +
    doc.head.innerHTML +
    "</head>" +
    doc.body.outerHTML +
    "</html>"
  );
}
