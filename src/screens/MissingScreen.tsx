import { BrowseScreen } from "./BrowseScreen";
import { strings } from "@/strings";

/** Missing files. Relink tools arrive with Phase 7 settings; the list is the is:missing search. */
export function MissingScreen() {
  return <BrowseScreen query="is:missing" title={strings.index.missing} />;
}
