import { BrowseScreen } from "./BrowseScreen";
import { strings } from "@/strings";

export function MissingScreen() {
  return <BrowseScreen query="is:missing" title={strings.index.missing} />;
}
