import { BrowseScreen } from "@/screens/BrowseScreen";
import { FilterActions } from "@/screens/FilterActions";
import { SubjectFacts, useSubject } from "@/screens/SubjectFacts";
import { AtlasScreen } from "@/screens/AtlasScreen";
import { TimelineScreen } from "@/screens/TimelineScreen";
import { titleOf } from "@/lib/queryText";
import { LibraryScreen } from "@/screens/LibraryScreen";
import { MissingScreen } from "@/screens/MissingScreen";
import { DevUiScreen } from "@/screens/dev/DevUiScreen";
import { DevMotionScreen } from "@/screens/dev/DevMotionScreen";
import { PlaceholderScreen } from "@/screens/PlaceholderScreen";
import { TriageScreen } from "@/screens/TriageScreen";
import { TagManagerScreen } from "@/screens/TagManagerScreen";
import { RulesScreen } from "@/screens/RulesScreen";
import { strings } from "@/strings";
import { MembersOnly } from "@/components/MembersOnly";
import { ImportScreen } from "@/screens/ImportScreen";
import { InboxScreen } from "@/screens/InboxScreen";
import { CollectionScreen, CollectionsScreen } from "@/screens/CollectionsScreen";
import { DuplicatesScreen } from "@/screens/DuplicatesScreen";
import { SettingsScreen } from "@/screens/SettingsScreen";
import { lazy, Suspense } from "react";

// The map and charts carry heavy libraries: loaded on first visit.
const MapScreen = lazy(() => import("@/screens/MapScreen"));
const InsightsScreen = lazy(() => import("@/screens/InsightsScreen"));
const IndexScreen = lazy(() => import("@/screens/IndexScreen"));

/**
 * The library filtered by a search. When the search is exactly one work or one person, the page
 * is theirs: the name is its title however it was reached, typed or followed (D-143).
 */
function FilteredLibrary({ q, title }: { q: string; title?: string }) {
  const { work, person } = useSubject(q);
  const name = title ?? work?.name ?? person?.name;
  return (
    <BrowseScreen query={q} title={name ?? (q ? titleOf(q, { or: strings.grid.or, not: strings.grid.not }) : strings.shell.library)} titleFromQuery={!name && !!q} layoutId={title ? `index-${title}` : undefined} below={<SubjectFacts query={q} />}>
      <FilterActions query={q} />
    </BrowseScreen>
  );
}

/** Map a location to its screen. Params come from the path; search from the router. */
export function renderScreen(pathname: string, search: Record<string, unknown>): React.ReactNode {
  const q = typeof search.q === "string" ? search.q : "";
  const title = typeof search.title === "string" ? search.title : undefined;
  if (pathname === "/") return <LibraryScreen />;
  if (pathname === "/browse") return <FilteredLibrary q={q} title={title} />;
  if (pathname === "/inbox") return <InboxScreen />;
  if (pathname === "/missing") return <MissingScreen />;
  if (pathname === "/collections") return <CollectionsScreen />;
  if (pathname === "/import")
    return (
      <MembersOnly feature="cardImport">
        <ImportScreen />
      </MembersOnly>
    );
  if (pathname === "/settings") return <SettingsScreen />;
  if (pathname === "/duplicates")
    return (
      <MembersOnly feature="duplicates">
        <DuplicatesScreen assetId={q || undefined} />
      </MembersOnly>
    );
  const coll = pathname.match(/^\/collection\/([^/]+)$/);
  if (coll) return <CollectionScreen id={decodeURIComponent(coll[1]!)} />;
  if (pathname === "/triage") return <TriageScreen />;
  if (pathname === "/map")
    return (
      <Suspense fallback={null}>
        <MapScreen workId={typeof search.work === "string" ? search.work : undefined} />
      </Suspense>
    );
  if (pathname === "/insights")
    return (
      <MembersOnly feature="insights">
        <Suspense fallback={null}>
          <InsightsScreen />
        </Suspense>
      </MembersOnly>
    );
  if (pathname === "/index")
    return (
      <Suspense fallback={null}>
        <IndexScreen />
      </Suspense>
    );
  if (pathname === "/atlas") return <AtlasScreen />;
  if (pathname === "/timeline")
    return (
      <MembersOnly feature="insights">
        <TimelineScreen query={q} />
      </MembersOnly>
    );
  if (pathname === "/tags") return <TagManagerScreen />;
  if (pathname === "/rules") return <RulesScreen />;
  if (pathname === "/dev/ui") return <DevUiScreen />;
  if (pathname === "/dev/motion") return <DevMotionScreen />;
  return <PlaceholderScreen pathname={pathname} />;
}
