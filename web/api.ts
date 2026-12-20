import { useEffect, useState } from "react";
import { appFetch } from "@hosty-sdk/app/browser-auth";

type RequestState<T> = { url?: string; data?: T; error?: string };

export function useResource<T>(url: string | undefined, refresh = 0, mode: "snapshot" | "live" = "snapshot") {
  const [state, set] = useState<RequestState<T>>({ url });
  useEffect(() => {
    if (!url) {
      set({});
      return;
    }
    let current: AbortController | undefined;
    const load = async () => {
      current?.abort();
      const request = new AbortController();
      current = request;
      const { signal } = request;
      try {
        const response = await appFetch(url, { signal });
        if (!response.ok) {
          const error =
            response.status === 410
              ? "Вариант удалён"
              : [403, 404].includes(response.status)
                ? "Макет недоступен или нет прав на просмотр"
                : "Не удалось загрузить данные";
          if (!signal.aborted) set({ url, error });
          return;
        }
        const data: T = await response.json();
        if (!signal.aborted) set({ url, data });
      } catch {
        if (!signal.aborted) set({ url, error: "Нет связи с Mockups" });
      }
    };
    // Returning from chat may change the selected version. Only refresh metadata
    // so the user's clicks survive if the current version is still present.
    function resume() {
      if (document.visibilityState === "visible") void load();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void load();
    }
    set({ url });
    void load();
    if (mode === "live") {
      document.addEventListener("visibilitychange", resume);
      window.addEventListener("pageshow", restore);
    }
    return () => {
      current?.abort();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", restore);
    };
  }, [url, refresh, mode]);
  return state.url === url ? state : { url };
}

export function useCover(url?: string) {
  const [image, set] = useState<string>();
  useEffect(() => {
    set(undefined);
    if (!url) return;
    const controller = new AbortController();
    let src: string | undefined;
    appFetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        src = URL.createObjectURL(blob);
        set(src);
      })
      .catch(() => {});
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [url]);
  return image;
}
