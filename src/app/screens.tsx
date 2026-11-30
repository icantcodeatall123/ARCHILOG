import { BrowseScreen } from "@/screens/BrowseScreen";
import { LibraryScreen } from "@/screens/LibraryScreen";
import { MissingScreen } from "@/screens/MissingScreen";
import { DevUiScreen } from "@/screens/dev/DevUiScreen";
import { DevMotionScreen } from "@/screens/dev/DevMotionScreen";
import { PlaceholderScreen } from "@/screens/PlaceholderScreen";
import { strings } from "@/strings";

/** Map a location to its screen. Params come from the path; search from the router. */
export function renderScreen(pathname: string, search: Record<string, unknown>): React.ReactNode {
  const q = typeof search.q === "string" ? search.q : "";
  const title = typeof search.title === "string" ? search.title : undefined;
  if (pathname === "/") return <LibraryScreen />;
  if (pathname === "/browse") return <BrowseScreen query={q} title={title ?? (q || strings.shell.library)} layoutId={title ? `index-${title}` : undefined} />;
  if (pathname === "/inbox") return <BrowseScreen query="is:untagged" title={strings.index.inbox} />;
  if (pathname === "/missing") return <MissingScreen />;
  if (pathname === "/dev/ui") return <DevUiScreen />;
  if (pathname === "/dev/motion") return <DevMotionScreen />;
  return <PlaceholderScreen pathname={pathname} />;
}
