// A hash router: "#/library", "#/library/12" (document 12 open beside the tree), "#/matters/3",
// "#/matters/new", "#/people". The hash keeps every screen a plain reload of the one HTML page the
// server serves. With no hash, a new matter: asking is what people come for.
import { useSyncExternalStore } from "react";

export type Route =
  | { screen: "library"; open: number | null }
  | { screen: "matter"; id: number }
  | { screen: "new-matter" }
  | { screen: "people" };

function parse(hash: string): Route {
  const [screen, arg] = hash.replace(/^#\/?/, "").split("/");
  const n = arg && /^\d+$/.test(arg) ? Number(arg) : null;
  if (screen === "library") return { screen: "library", open: n };
  if (screen === "matters" && n !== null) return { screen: "matter", id: n };
  if (screen === "people") return { screen: "people" };
  return { screen: "new-matter" };
}

export function href(route: Route): string {
  switch (route.screen) {
    case "library":
      return route.open === null ? "#/library" : `#/library/${route.open}`;
    case "matter":
      return `#/matters/${route.id}`;
    case "new-matter":
      return "#/matters/new";
    case "people":
      return "#/people";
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
