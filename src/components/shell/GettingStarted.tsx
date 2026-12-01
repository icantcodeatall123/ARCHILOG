// Getting started: a short stepped walkthrough. It opens once on first run (after the starter
// catalog question) and again from the command palette or Settings.
import { Fragment, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useQueryClient } from "@tanstack/react-query";
import { saveSettings, useAppInfo, useSettings } from "@/ipc/queries";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { isTauri } from "@/lib/platform";
import { effectiveKeys } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { IconSearch } from "@/components/icons";
import { pickFolders } from "@/screens/WelcomeScreen";

const t = strings.tour;

/** Shortcuts shown on each step, by action id (so the user's own keys show). */
const STEP_KEYS: string[][] = [[], [], ["goIndex", "search", "palette"], ["tag", "building", "favorite", "goInbox"], ["open", "annotate", "overlay"], ["compare", "quickLook", "goCollections", "sheet"]];

export function GettingStarted() {
  const open = useUiStore((s) => s.tourOpen);
  const set = useUiStore((s) => s.set);
  const settings = useSettings();
  const info = useAppInfo();
  const client = useQueryClient();
  const tourDone = settings.data?.tourDone;
  const starterAsked = info.data?.starterCatalog === "ask";

  // First run: open once the starter catalog question is answered.
  useEffect(() => {
    if (tourDone === false && info.data && !starterAsked) set({ tourOpen: true });
  }, [tourDone, starterAsked, info.data, set]);

  const close = () => {
    set({ tourOpen: false });
    if (tourDone === false) void saveSettings(client, { tourDone: true }).catch(() => {});
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()} title={t.title} hideTitle flush className="w-[min(880px,calc(100vw-48px))]">
      <Tour onClose={close} overrides={settings.data?.shortcuts} />
    </Dialog>
  );
}

function Tour({ onClose, overrides }: { onClose: () => void; overrides?: Record<string, string> }) {
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const client = useQueryClient();
  const n = t.steps.length;
  const last = step === n - 1;
  const s = t.steps[step]!;
  const go = (i: number) => {
    if (i < 0 || i >= n || i === step) return;
    setDir(i > step ? 1 : -1);
    setStep(i);
  };
  const keys = STEP_KEYS[step] ?? [];

  return (
    <div
      className="grid h-[min(520px,calc(100vh-64px))] grid-cols-[208px_minmax(0,1fr)]"
      onKeyDown={(e) => {
        const tag = (e.target as HTMLElement).tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        if (e.key === "ArrowRight") go(step + 1);
        else if (e.key === "ArrowLeft") go(step - 1);
      }}
    >
      <nav aria-label={t.title} className="flex min-h-0 flex-col bg-surface px-3 pt-7 pb-5">
        <div className="px-3">
          <div aria-hidden className="h-1 w-8 rounded-full bg-brand" />
          <p className="caps mt-4 text-2xs font-semibold text-ink-3">{t.title}</p>
        </div>
        <ol className="mt-3 space-y-0.5">
          {t.steps.map((x, i) => (
            <li key={x.short}>
              <button
                type="button"
                aria-current={i === step ? "step" : undefined}
                onClick={() => go(i)}
                className={cn(
                  "flex w-full items-baseline gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors duration-[var(--al-dur-fast)]",
                  i === step ? "bg-canvas text-ink shadow-raised" : "text-ink-3 hover:bg-hover hover:text-ink",
                )}
              >
                <span className={cn("tabular w-3 shrink-0 text-xs", i === step ? "text-brand" : "text-ink-4")}>{i + 1}</span>
                <span>{x.short}</span>
              </button>
            </li>
          ))}
        </ol>
        <p className="mt-auto px-3 text-xs leading-[var(--al-leading-normal)] text-ink-3">{t.reopen}</p>
      </nav>

      <section className="flex min-h-0 min-w-0 flex-col" aria-live="polite">
        <div className="al-scroll min-h-0 flex-1 overflow-x-hidden px-10 pt-9">
          <AnimatePresence mode="wait" initial={false} custom={dir}>
            <motion.div
              key={step}
              custom={dir}
              initial={reduce ? { opacity: 0 } : { opacity: 0, x: 12 * dir }}
              animate={{ opacity: 1, x: 0, transition: { duration: m.durBase, ease: m.easeOut } }}
              exit={reduce ? { opacity: 0, transition: { duration: m.durExit } } : { opacity: 0, x: -8 * dir, transition: { duration: m.durExit, ease: m.easeExit } }}
            >
              <p className="caps text-2xs text-ink-3">{t.step(step + 1, n)}</p>
              <h2 className="display mt-3 text-2xl leading-[var(--al-leading-snug)] font-medium text-balance">{s.title}</h2>
              <p className="mt-3 max-w-[54ch] text-md leading-[var(--al-leading-normal)] text-ink-2">{s.body}</p>

              {step === 2 && <FindVignette />}
              {step === 4 ? (
                <div className="mt-7 flex flex-wrap items-start gap-x-10 gap-y-6">
                  <BoxVignette />
                  <KeyList ids={keys} overrides={overrides} />
                </div>
              ) : (
                keys.length > 0 && <KeyList ids={keys} overrides={overrides} />
              )}
              {s.points && <Points items={s.points} />}
              {step === 1 && (
                <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
                  {isTauri() && (
                    <Button variant="secondary" onClick={() => void pickFolders(client)}>
                      {t.addFolders}
                    </Button>
                  )}
                  <span className="text-sm text-ink-3">{t.dropHint}</span>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="flex items-center gap-3 border-t border-line px-10 py-5">
          {!last && (
            <Button variant="ghost" className="-ml-3.5" onClick={onClose}>
              {t.skip}
            </Button>
          )}
          <div className="ml-auto flex items-center gap-3">
            {step > 0 && <Button onClick={() => go(step - 1)}>{t.back}</Button>}
            <Button variant="primary" autoFocus onClick={() => (last ? onClose() : go(step + 1))}>
              {last ? t.finish : t.next}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

function Points({ items }: { items: string[] }) {
  return (
    <ul className="mt-6 max-w-[54ch] space-y-2.5">
      {items.map((p) => (
        <li key={p} className="flex gap-3 text-sm leading-[var(--al-leading-normal)] text-ink-2">
          <span aria-hidden className="mt-[7px] size-1.5 shrink-0 rounded-full bg-brand" />
          {p}
        </li>
      ))}
    </ul>
  );
}

function KeyList({ ids, overrides }: { ids: string[]; overrides?: Record<string, string> }) {
  return (
    <dl className="mt-6 grid grid-cols-[max-content_max-content] items-center gap-x-4 gap-y-2.5 first:mt-0">
      {ids.map((id) => (
        <Fragment key={id}>
          <dt className="flex">
            <Kbd keys={effectiveKeys(id, overrides)} />
          </dt>
          <dd className="text-sm text-ink-2">{t.keys[id]}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** The search field with an example query. */
function FindVignette() {
  return (
    <div aria-hidden className="mt-5 flex h-10 max-w-[360px] items-center gap-2.5 rounded-lg border border-line-strong bg-canvas px-3.5 text-base text-ink">
      <span className="flex text-ink-3">
        <IconSearch />
      </span>
      <span className="truncate">{t.example}</span>
      <span className="ml-auto h-4 w-px bg-brand" />
    </div>
  );
}

/** A drawn interior with a tagged box around the stair. */
function BoxVignette() {
  return (
    <figure aria-hidden className="relative w-[288px] shrink-0 overflow-hidden rounded-lg bg-surface-2 text-ink-3">
      <svg viewBox="0 0 320 180" className="block w-full" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinejoin="round">
        <line x1="0" y1="152" x2="320" y2="152" />
        <rect x="36" y="22" width="16" height="130" />
        <rect x="236" y="38" width="58" height="64" />
        <line x1="265" y1="38" x2="265" y2="102" />
        <line x1="236" y1="70" x2="294" y2="70" />
        <path d="M110 152V137H125V122H140V107H155V92H170V77H185V62H200V152" fill="currentColor" fillOpacity={0.12} />
        <line x1="200" y1="62" x2="200" y2="40" />
        <line x1="110" y1="125" x2="200" y2="35" strokeOpacity={0.5} />
      </svg>
      {/* The box, in the same proportions as the drawing (320 × 180). */}
      <div className="absolute rounded-xs border-2 border-brand" style={{ left: "31.25%", top: "16.5%", width: "33.75%", height: "70%" }}>
        <span className="caps absolute -top-0.5 left-[-2px] -translate-y-full rounded-xs bg-brand px-1.5 py-0.5 text-2xs font-medium text-on-brand">{t.boxTag}</span>
        {(["-top-1 -left-1", "-top-1 -right-1", "-bottom-1 -left-1", "-bottom-1 -right-1"] as const).map((pos) => (
          <span key={pos} className={cn("absolute size-2 rounded-xs border border-brand bg-canvas", pos)} />
        ))}
      </div>
    </figure>
  );
}
