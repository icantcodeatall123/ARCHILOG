import { createRootRoute, createRoute, createRouter, createHashHistory } from "@tanstack/react-router";
import { RootShell } from "./RootShell";

const Empty = () => null;

type BrowseSearch = { q?: string; title?: string };

const rootRoute = createRootRoute({ component: RootShell });

// Screens are rendered by the keep-alive host in RootShell; routes only carry typed params.
const libraryRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Empty });
const browseRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/browse",
  component: Empty,
  validateSearch: (s: Record<string, unknown>): BrowseSearch => ({
    q: typeof s.q === "string" ? s.q : "",
    title: typeof s.title === "string" ? s.title : undefined,
  }),
});
const inboxRoute = createRoute({ getParentRoute: () => rootRoute, path: "/inbox", component: Empty });
const missingRoute = createRoute({ getParentRoute: () => rootRoute, path: "/missing", component: Empty });
const collectionsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/collections", component: Empty });
const collectionRoute = createRoute({ getParentRoute: () => rootRoute, path: "/collection/$id", component: Empty });
const importRoute = createRoute({ getParentRoute: () => rootRoute, path: "/import", component: Empty });
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/settings", component: Empty });
const mapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/map",
  component: Empty,
  validateSearch: (s: Record<string, unknown>): { work?: string } => ({ work: typeof s.work === "string" && s.work ? s.work : undefined }),
});
const insightsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/insights", component: Empty });
const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/index", component: Empty });
const atlasRoute = createRoute({ getParentRoute: () => rootRoute, path: "/atlas", component: Empty });
const timelineRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/timeline",
  component: Empty,
  validateSearch: (s: Record<string, unknown>): { q?: string } => ({ q: typeof s.q === "string" && s.q ? s.q : undefined }),
});
const triageRoute = createRoute({ getParentRoute: () => rootRoute, path: "/triage", component: Empty });
const duplicatesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/duplicates",
  component: Empty,
  validateSearch: (s: Record<string, unknown>): { q?: string } => ({ q: typeof s.q === "string" && s.q ? s.q : undefined }),
});
const tagManagerRoute = createRoute({ getParentRoute: () => rootRoute, path: "/tags", component: Empty });
const rulesRoute = createRoute({ getParentRoute: () => rootRoute, path: "/rules", component: Empty });
const devUiRoute = createRoute({ getParentRoute: () => rootRoute, path: "/dev/ui", component: Empty });
const devMotionRoute = createRoute({ getParentRoute: () => rootRoute, path: "/dev/motion", component: Empty });

const routeTree = rootRoute.addChildren([
  libraryRoute,
  browseRoute,
  inboxRoute,
  missingRoute,
  collectionsRoute,
  collectionRoute,
  importRoute,
  settingsRoute,
  triageRoute,
  mapRoute,
  insightsRoute,
  indexRoute,
  atlasRoute,
  timelineRoute,
  duplicatesRoute,
  tagManagerRoute,
  rulesRoute,
  devUiRoute,
  devMotionRoute,
]);

export function makeRouter() {
  // Hash history: the app is served from a single file in production builds.
  return createRouter({ routeTree, history: createHashHistory(), defaultPreload: "intent" });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof makeRouter>;
  }
}
