import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AppIdentityBridge } from "@hosty-sdk/app/react";
import { Gallery } from "./web/Gallery";
import { Viewer } from "./web/Viewer";
import "./style.css";

// Hosty uses state for PKCE. Keep the requested prototype state out of its callback.
const launch = new URL(location.href);
if (
  launch.pathname.startsWith("/m/") &&
  launch.searchParams.has("state") &&
  !launch.searchParams.has("code") &&
  !launch.searchParams.has("error")
) {
  launch.searchParams.set("initial", launch.searchParams.get("state")!);
  launch.searchParams.delete("state");
  history.replaceState(null, "", launch);
}

function App() {
  const [url, setUrl] = useState(() => new URL(location.href));
  useEffect(() => {
    function back() {
      setUrl(new URL(location.href));
    }
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const match = /^\/m\/([a-z0-9-]+)(?:\/v\/(\d+))?$/.exec(url.pathname);
  if (!match) return <Gallery requested={url.searchParams.get("project")} />;
  function navigate(path: string) {
    history.pushState(null, "", path);
    setUrl(new URL(location.href));
  }
  return (
    <Viewer
      key={match[1]}
      id={match[1]}
      number={match[2] ? Number(match[2]) : undefined}
      query={url.searchParams}
      navigate={navigate}
    />
  );
}

createRoot(document.getElementById("root")!).render(
  <AppIdentityBridge>
    <App />
  </AppIdentityBridge>,
);
