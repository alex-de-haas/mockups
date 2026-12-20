import { createRoot } from "react-dom/client";
import { AppIdentityBridge, HostThemeBridge } from "@hosty-sdk/app/react";
import { App } from "./web/App";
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

createRoot(document.getElementById("root")!).render(
  <>
    <HostThemeBridge />
    <AppIdentityBridge>
      <App />
    </AppIdentityBridge>
  </>,
);
