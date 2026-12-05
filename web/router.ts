// A hash router: "#/acervo/12", "#/assuntos/3", "#/assuntos/novo", "#/admin". The hash keeps every
// screen a plain reload of the one HTML page the server serves.
import { useSyncExternalStore } from "react";

export type Route =
  | { screen: "library"; folder: number | null }
  | { screen: "matter"; id: number }
  | { screen: "new-matter" }
  | { screen: "admin" };

function parse(hash: string): Route {
  const [screen, arg] = hash.replace(/^#\/?/, "").split("/");
  if (screen === "assuntos") return arg && /^\d+$/.test(arg) ? { screen: "matter", id: Number(arg) } : { screen: "new-matter" };
  if (screen === "admin") return { screen: "admin" };
  return { screen: "library", folder: arg && /^\d+$/.test(arg) ? Number(arg) : null };
}

export function href(route: Route): string {
  switch (route.screen) {
    case "library":
      return route.folder === null ? "#/acervo" : `#/acervo/${route.folder}`;
    case "matter":
      return `#/assuntos/${route.id}`;
    case "new-matter":
      return "#/assuntos/novo";
    case "admin":
      return "#/admin";
  }
}

export function go(route: Route) {
  location.hash = href(route);
}

const subscribe = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  return parse(hash);
}
