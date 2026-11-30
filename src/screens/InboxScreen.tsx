import { useNavigate } from "@tanstack/react-router";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { BrowseScreen } from "./BrowseScreen";

/** Images with no building and no tags, with a way into keyboard triage. */
export function InboxScreen() {
  const navigate = useNavigate();
  return (
    <BrowseScreen query="is:untagged" title={strings.index.inbox}>
      <Button variant="primary" onClick={() => void navigate({ to: "/triage" })}>
        {strings.triage.start}
      </Button>
    </BrowseScreen>
  );
}
