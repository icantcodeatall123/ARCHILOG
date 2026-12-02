import { BrowseScreen } from "@/screens/BrowseScreen";
import { WorksScreen } from "@/screens/WorksScreen";
import { titleOf } from "@/lib/queryText";
import { LibraryScreen } from "@/screens/LibraryScreen";
import { MissingScreen } from "@/screens/MissingScreen";
import { DevUiScreen } from "@/screens/dev/DevUiScreen";
import { DevMotionScreen } from "@/screens/dev/DevMotionScreen";
import { PlaceholderScreen } from "@/screens/PlaceholderScreen";
import { BuildingScreen, PersonScreen, PlaceScreen, TagScreen } from "@/screens/entities";
import { TriageScreen } from "@/screens/TriageScreen";
import { TagManagerScreen } from "@/screens/TagManagerScreen";
import { RulesScreen } from "@/screens/RulesScreen";
import { strings } from "@/strings";
import { InboxScreen } from "@/screens/InboxScreen";
import { CollectionScreen, CollectionsScreen } from "@/screens/CollectionsScreen";
import { DuplicatesScreen } from "@/screens/DuplicatesScreen";
import { SettingsScreen } from "@/screens/SettingsScreen";
import { lazy, Suspense } from "react";

// The map and charts carry heavy libraries: loaded on first visit.
const MapScreen = lazy(() => import("@/screens/MapScreen"));
const InsightsScreen = lazy(() => import("@/screens/InsightsScreen"));

/** Map a location to its screen. Params come from the path; search from the router. */
export function renderScreen(pathname: string, search: Record<string, unknown>): React.ReactNode {
  const q = typeof search.q === "string" ? search.q : "";
  const title = typeof search.title === "string" ? search.title : undefined;
  if (pathname === "/") return <LibraryScreen />;
  if (pathname === "/browse") return <BrowseScreen query={q} title={title ?? (q ? titleOf(q, { or: strings.grid.or, not: strings.grid.not }) : strings.shell.library)} titleFromQuery={!title && !!q} layoutId={title ? `index-${title}` : undefined} />;
  const works = pathname.match(/^\/works\/(.+)$/);
  if (works) return <WorksScreen kind={decodeURIComponent(works[1]!)} within={q} />;
  if (pathname === "/inbox") return <InboxScreen />;
  if (pathname === "/missing") return <MissingScreen />;
  const m = pathname.match(/^\/(building|person|tag)\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[2]!);
    if (m[1] === "building") return <BuildingScreen id={id} />;
    if (m[1] === "person") return <PersonScreen id={id} />;
    return <TagScreen id={id} />;
  }
  const place = pathname.match(/^\/place\/(city|country)\/(.+)$/);
  if (place) return <PlaceScreen kind={place[1] as "city" | "country"} name={decodeURIComponent(place[2]!)} />;
  if (pathname === "/collections") return <CollectionsScreen />;
  if (pathname === "/settings") return <SettingsScreen />;
  if (pathname === "/duplicates") return <DuplicatesScreen assetId={q || undefined} />;
  const coll = pathname.match(/^\/collection\/([^/]+)$/);
  if (coll) return <CollectionScreen id={decodeURIComponent(coll[1]!)} />;
  if (pathname === "/triage") return <TriageScreen />;
  if (pathname === "/map")
    return (
      <Suspense fallback={null}>
        <MapScreen />
      </Suspense>
    );
  if (pathname === "/insights")
    return (
      <Suspense fallback={null}>
        <InsightsScreen />
      </Suspense>
    );
  if (pathname === "/tags") return <TagManagerScreen />;
  if (pathname === "/rules") return <RulesScreen />;
  if (pathname === "/dev/ui") return <DevUiScreen />;
  if (pathname === "/dev/motion") return <DevMotionScreen />;
  return <PlaceholderScreen pathname={pathname} />;
}
