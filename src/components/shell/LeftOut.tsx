import { useEffect } from "react";
import { toast } from "sonner";
import { useJobs, usePremium } from "@/ipc/queries";
import { useOpenPremium } from "@/lib/premium";
import { strings } from "@/strings";

const s = strings.premium;
const KEY = "plinth.leftOut.v1";

/** How many were left out of each folder when the user was last told. */
function told(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

const shown = new Set<string>();

/**
 * Says when images were left out because the library is full (D-183). Folders are looked at again
 * at every start, and some every minute, so a folder is mentioned only when more of it is left out
 * than the last time.
 */
export function LeftOut() {
  const jobs = useJobs().data;
  const limit = usePremium().data?.imageLimit;
  const open = useOpenPremium();

  useEffect(() => {
    let left = 0;
    const known = told();
    for (const j of jobs ?? []) {
      if (j.status !== "done" || !j.rootId || shown.has(j.id)) continue;
      shown.add(j.id);
      if (j.kind === "add" || j.leftOut > (known[j.rootId] ?? 0)) left += j.leftOut;
      if (j.kind === "scan") known[j.rootId] = j.leftOut;
    }
    try {
      localStorage.setItem(KEY, JSON.stringify(known));
    } catch {
      /* storage blocked */
    }
    if (left === 0 || !limit) return;
    toast(s.leftOut(left, limit), { id: "left-out", description: s.leftOutHint, duration: 10_000, action: { label: s.buy, onClick: open } });
  }, [jobs, limit, open]);

  return null;
}
