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
  // Parsing a fragment inside <html> would discard root attributes such as dir and class.
  const doc = new DOMParser().parseFromString(decode(page.name), "text/html");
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
  const charset = doc.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  const csp = doc.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content = staticPreview
    ? policy.replace("script-src 'unsafe-inline' data:", "script-src 'none'")
    : policy;
  const referrer = doc.createElement("meta");
  referrer.name = "referrer";
  referrer.content = "no-referrer";
  if (staticPreview) {
    doc.querySelectorAll("script").forEach((s) => s.remove());
  } else {
    const script = doc.createElement("script");
    script.textContent = bridgeScript(files, page, decode);
    doc.head.prepend(script);
  }
  // Apply the policy before the bridge and any user-supplied content in either mode.
  doc.head.prepend(charset, csp, referrer);
  return "<!doctype html>" + doc.documentElement.outerHTML;
}

function bridgeScript(
  files: Bundle,
  page: NonNullable<ReturnType<typeof localPath>>,
  decode: (name: string) => string,
) {
  const data = Object.fromEntries(
    Object.keys(files)
      .filter((name) => name.endsWith(".json"))
      .map((name) => [name, decode(name)]),
  );
  const options = JSON.stringify({ ...page, data }).replaceAll("<", "\\u003c");
  return `{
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
  }`;
}
