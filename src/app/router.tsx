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
const worksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/works/$kind",
  component: Empty,
  validateSearch: (s: Record<string, unknown>): { q?: string } => ({ q: typeof s.q === "string" && s.q ? s.q : undefined }),
});
const inboxRoute = createRoute({ getParentRoute: () => rootRoute, path: "/inbox", component: Empty });
const missingRoute = createRoute({ getParentRoute: () => rootRoute, path: "/missing", component: Empty });
const collectionsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/collections", component: Empty });
const collectionRoute = createRoute({ getParentRoute: () => rootRoute, path: "/collection/$id", component: Empty });
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/settings", component: Empty });
const buildingRoute = createRoute({ getParentRoute: () => rootRoute, path: "/building/$id", component: Empty });
const personRoute = createRoute({ getParentRoute: () => rootRoute, path: "/person/$id", component: Empty });
const tagRoute = createRoute({ getParentRoute: () => rootRoute, path: "/tag/$id", component: Empty });
const placeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/place/$kind/$name", component: Empty });
const mapRoute = createRoute({ getParentRoute: () => rootRoute, path: "/map", component: Empty });
const insightsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/insights", component: Empty });
const triageRoute = createRoute({ getParentRoute: () => rootRoute, path: "/triage", component: Empty });
const duplicatesRoute = createRoute({ getParentRoute: () => rootRoute, path: "/duplicates", component: Empty });
const tagManagerRoute = createRoute({ getParentRoute: () => rootRoute, path: "/tags", component: Empty });
const rulesRoute = createRoute({ getParentRoute: () => rootRoute, path: "/rules", component: Empty });
const devUiRoute = createRoute({ getParentRoute: () => rootRoute, path: "/dev/ui", component: Empty });
const devMotionRoute = createRoute({ getParentRoute: () => rootRoute, path: "/dev/motion", component: Empty });

const routeTree = rootRoute.addChildren([
  libraryRoute,
  browseRoute,
  worksRoute,
  inboxRoute,
  missingRoute,
  collectionsRoute,
  collectionRoute,
  settingsRoute,
  buildingRoute,
  personRoute,
  tagRoute,
  placeRoute,
  triageRoute,
  mapRoute,
  insightsRoute,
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
