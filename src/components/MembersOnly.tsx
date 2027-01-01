import type { PremiumFeature } from "@/ipc/types";
import { useLocked, useOpenPremium } from "@/lib/premium";
import { titleCase } from "@/lib/titleCase";
import { EmptyState } from "@/screens/BrowseScreen";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";

/** A screen that is part of premium: itself for a member, and what it is for everyone else. */
export function MembersOnly({ feature, children }: { feature: PremiumFeature; children: React.ReactNode }) {
  const open = useOpenPremium();
  const s = strings.premium;
  if (!useLocked(feature)) return children;
  return (
    <EmptyState
      title={titleCase(s.features[feature].name)}
      hint={`${s.features[feature].about} ${s.partOf}`}
      action={
        <Button variant="primary" onClick={open}>
          {s.buy}
        </Button>
      }
    />
  );
}
