import { EmptyState } from "./BrowseScreen";

/** Screens that arrive in a later phase. */
export function PlaceholderScreen({ pathname }: { pathname: string }) {
  return <EmptyState title={pathname} hint="" />;
}
