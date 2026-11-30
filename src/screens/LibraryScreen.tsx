import { useRoots } from "@/ipc/queries";
import { strings } from "@/strings";
import { BrowseScreen } from "./BrowseScreen";
import { WelcomeScreen } from "./WelcomeScreen";

export function LibraryScreen() {
  const roots = useRoots();
  if (roots.isPending) return null;
  if (roots.data && roots.data.length === 0) return <WelcomeScreen />;
  return <BrowseScreen query="" title={strings.shell.library} />;
}
