import type { FoundWork, IdentificationInfo, ViewerItem } from "@/ipc/types";
import { useAnswerSuggestion, useClaude } from "@/ipc/queries";
import { askClaudeApp, useIdentify } from "@/lib/identify";
import { placeLine } from "@/lib/places";
import { titleCase } from "@/lib/titleCase";
import { cn } from "@/lib/utils";
import { kindLabel } from "@/lib/works";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";

const s = strings.claude;
const QUIET = "text-sm text-ink-3 [overflow-wrap:anywhere]";
const LINK = "h-7 text-sm text-ink-2 hover:text-ink disabled:opacity-40";

const facts = (w: FoundWork) =>
  [kindLabel(w.kind ?? (w.domain === "art" ? "artwork" : "building")), w.medium, w.yearEnd ?? w.yearStart, w.dimensions, w.heldAt, placeLine({ city: w.city, region: w.region, country: w.country })].filter(Boolean).join(" / ");

function Suggested({ item, info, work, shortcut, onUsed }: { item: ViewerItem; info: IdentificationInfo; work: FoundWork; shortcut?: string; onUsed?: () => void }) {
  const answer = useAnswerSuggestion();
  const say = (use: boolean) => answer.mutate({ assetId: item.id, use }, { onSuccess: use ? onUsed : undefined });
  const useIt = (
    <Button variant="primary" size="sm" aria-keyshortcuts={shortcut} disabled={answer.isPending} onClick={() => say(true)}>
      {item.buildings.length > 0 ? s.useInstead : s.use}
    </Button>
  );
  return (
    <>
      <h3 className="font-display text-md font-bold text-ink">{titleCase(s.suggests)}</h3>
      <p className="mt-2.5 text-lg leading-[var(--al-leading-snug)] font-medium [overflow-wrap:anywhere]">{work.title}</p>
      {work.creators.length > 0 && <p className="mt-0.5 text-sm text-ink-2 [overflow-wrap:anywhere]">{work.creators.map((c) => c.name).join(", ")}</p>}
      <p className="mt-0.5 text-2xs text-ink-3 [overflow-wrap:anywhere]">{facts(work)}</p>
      <p className={cn("mt-2.5", QUIET)}>{[s.confidence[info.found?.confidence ?? "unsure"], info.found?.reason].filter(Boolean).join(" ")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {shortcut ? (
          <Tooltip label={s.use} shortcut={shortcut} side="top">
            {useIt}
          </Tooltip>
        ) : (
          useIt
        )}
        <Button variant="ghost" size="sm" disabled={answer.isPending} onClick={() => say(false)}>
          {s.wrong}
        </Button>
      </div>
    </>
  );
}

/**
 * What the user's Claude says about an image (D-170): a suggestion to use or set aside, a line on
 * a work it filed, or why there is no answer. With nothing asked yet it offers to ask.
 */
export function Suggestion({ item, shortcut, onUsed, className }: { item: ViewerItem; shortcut?: string; onUsed?: () => void; className?: string }) {
  const claude = useClaude().data;
  const answer = useAnswerSuggestion();
  const identify = useIdentify();
  const info = item.identification;
  const ask = (label: string) => (
    <button type="button" className={cn("-ml-1.5 rounded-sm px-1.5 hover:bg-hover", LINK)} onClick={() => void identify([item.id])}>
      {label}
    </button>
  );
  let body: React.ReactNode = null;
  if (info?.status === "review" && info.found?.work) {
    body = <Suggested item={item} info={info} work={info.found.work} shortcut={shortcut} onUsed={onUsed} />;
  } else if (info?.status === "waiting" || info?.status === "running") {
    // Without a key the image waits until the user asks in their Claude app.
    const byApp = info.status === "waiting" && claude?.appLink && !claude.keyEnds;
    body = (
      <>
        <p className={QUIET}>{info.status === "running" ? s.looking : byApp ? s.waitingApp : claude?.problem ? s.problems[claude.problem] : s.waiting}</p>
        {byApp && (
          <button type="button" className={LINK} onClick={() => void askClaudeApp()}>
            {s.appAsk}
          </button>
        )}
      </>
    );
  } else if (info?.status === "applied") {
    body = (
      <>
        <p className={QUIET}>{[s.filed, info.found?.reason].filter(Boolean).join(" ")}</p>
        <button type="button" className={LINK} disabled={answer.isPending} onClick={() => answer.mutate({ assetId: item.id, use: false })}>
          {s.wrong}
        </button>
      </>
    );
  } else if (item.buildings.length === 0 && !item.anonymous) {
    const none = info?.status === "unknown" ? s.unknown : info?.status === "failed" ? (s.failures[info.error ?? ""] ?? s.failures.rejected) : null;
    body = (
      <>
        {none && <p className={QUIET}>{none}</p>}
        {ask(none ? s.askAgain : s.identify)}
      </>
    );
  }
  return body && <section className={cn("border-t border-line px-5 py-4", className)}>{body}</section>;
}
