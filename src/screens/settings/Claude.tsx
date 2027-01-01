import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { keys } from "@/ipc/keys";
import { saveSettings, useClaude, useSettings } from "@/ipc/queries";
import type { ClaudeProblem, ClaudeState } from "@/ipc/types";
import { CLAUDE_MODELS, askClaudeApp, claudeModel, costText } from "@/lib/identify";
import { useLocked, useOpenPremium } from "@/lib/premium";
import { titleCase } from "@/lib/titleCase";
import { strings } from "@/strings";
import { QueryLink } from "@/components/Links";
import { Button } from "@/components/ui/button";
import { Input, Segmented, Switch } from "@/components/ui/controls";
import { Count } from "@/components/ui/count";
import { Row, Section, useSave } from "./parts";

const s = strings.claude;

/** Run a call that changes the link, then read its state again. */
function useAct() {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const act = async <T,>(f: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    try {
      return await f();
    } catch (e) {
      toast.error(errorMessage(e));
      return undefined;
    } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: keys.claude });
    }
  };
  return { act, busy };
}

function LinkKey() {
  const { act, busy } = useAct();
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState<ClaudeProblem | null>(null);
  const link = async () => {
    const p = await act(() => api.linkClaude(key));
    if (p === undefined) return;
    setProblem(p);
    if (p === null) {
      setKey("");
      toast(s.linkedToast, { duration: 2500 });
    }
  };
  return (
    <form
      className="py-2.5"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (key.trim() && !busy) void link();
      }}
    >
      <div className="flex max-w-xl items-center gap-2">
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          aria-label={s.key}
          placeholder={s.keyPlaceholder}
          aria-invalid={!!problem}
          className="min-w-0 flex-1"
          onChange={(ev) => {
            setKey(ev.target.value);
            setProblem(null);
          }}
        />
        <Button type="submit" variant="primary" disabled={!key.trim() || busy}>
          {busy ? s.checking : s.link}
        </Button>
      </div>
      {problem && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {problem === "key" ? s.keyRefused : s.problems[problem]}
        </p>
      )}
      <Button variant="ghost" size="sm" className="mt-2 -ml-3" onClick={() => void act(api.openConsole)}>
        {s.makeKey}
      </Button>
    </form>
  );
}

/** Let the Claude app on this computer work on the library, on the plan the user has (D-172). */
function AppLink({ claude, on }: { claude: ClaudeState; on: boolean }) {
  const client = useQueryClient();
  const { act, busy } = useAct();
  const copyCommand = async () => {
    await navigator.clipboard.writeText(await api.claudeCodeCommand());
    toast(s.appCodeCopied, { duration: 2500 });
  };
  return (
    <>
      <Row label={s.appLink} hint={s.appLinkHint}>
        <Switch checked={on} onChange={(v) => void act(() => saveSettings(client, { claudeAppLink: v }))} label={s.appLink} />
      </Row>
      {on && (
        <>
          <Row label={claude.appSeen ? s.appSeen : s.appUnseen} hint={claude.appSeen ? undefined : s.appUnseenHint}>
            {claude.appSeen && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act(() => api.addToClaudeApp(false))}>
                {s.appAddAgain}
              </Button>
            )}
            {claude.appSeen ? (
              <Button size="sm" onClick={() => void askClaudeApp()}>
                {s.appAsk}
              </Button>
            ) : (
              <Button variant="primary" size="sm" disabled={busy} onClick={() => void act(() => api.addToClaudeApp(false))}>
                {s.appAdd}
              </Button>
            )}
          </Row>
          <div className="-ml-3 flex flex-wrap gap-x-1">
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act(() => api.addToClaudeApp(true))}>
              {s.appShow}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act(copyCommand)}>
              {s.appCode}
            </Button>
          </div>
        </>
      )}
    </>
  );
}

/** Link the user's own Claude, and what it may do by itself (D-171). */
export function ClaudeSettings() {
  const claude = useClaude().data;
  const settings = useSettings().data;
  const save = useSave();
  const { act, busy } = useAct();
  const counts = claude?.counts;
  const waiting = counts?.waiting ?? 0;
  const locked = useLocked("identify");
  const openPremium = useOpenPremium();
  if (locked)
    return (
      <Section id="claude" title={s.title} intro={s.intro}>
        <Row label={strings.premium.partOf}>
          <Button variant="primary" onClick={openPremium}>
            {strings.premium.buy}
          </Button>
        </Row>
      </Section>
    );
  return (
    <Section id="claude" title={s.title} intro={s.intro}>
      <h3 className="font-display text-md font-bold text-ink">{titleCase(s.withApp)}</h3>
      <p className="mt-1 max-w-2xl text-sm text-ink-3">{s.withAppHint}</p>
      <div className="mt-2">{claude && <AppLink claude={claude} on={settings?.claudeAppLink ?? claude.appLink} />}</div>
      <h3 className="mt-6 border-t border-line pt-5 font-display text-md font-bold text-ink">{titleCase(s.withKey)}</h3>
      <p className="mt-1 max-w-2xl text-sm text-ink-3">{s.withKeyHint}</p>
      <div className="mt-2">
        {claude && !claude.keyEnds && <LinkKey />}
        {claude?.keyEnds && (
          <>
            <Row label={s.linked(claude.keyEnds)}>
              <Button variant="dangerQuiet" size="sm" disabled={busy} onClick={() => void act(api.unlinkClaude)}>
                {s.unlink}
              </Button>
            </Row>
            {claude.problem && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2.5">
                <p className="text-sm text-danger">{[s.problems[claude.problem], waiting > 0 && s.held(waiting)].filter(Boolean).join(" ")}</p>
                <Button size="sm" disabled={busy} onClick={() => void act(api.retryIdentify)}>
                  {strings.errors.tryAgain}
                </Button>
              </div>
            )}
            {claude.offered > 0 && (
              <Row label={s.offer(claude.offered, costText(settings?.claudeModel, claude.offered))}>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act(() => api.answerIdentifyOffer(false))}>
                  {s.offerNo}
                </Button>
                <Button size="sm" disabled={busy} onClick={() => void act(() => api.answerIdentifyOffer(true))}>
                  {s.offerYes}
                </Button>
              </Row>
            )}
            <Row label={s.model} hint={s.costHint(costText(settings?.claudeModel, 100))}>
              <Segmented label={s.model} value={claudeModel(settings?.claudeModel).id} onChange={(claudeModel) => void save({ claudeModel })} options={CLAUDE_MODELS.map((m) => ({ value: m.id, label: m.name }))} />
            </Row>
            <Row label={s.newArchitecture}>
              <Switch checked={settings?.identifyNewArchitecture ?? false} onChange={(v) => void save({ identifyNewArchitecture: v })} label={s.newArchitecture} />
            </Row>
            <Row label={s.newArt}>
              <Switch checked={settings?.identifyNewArt ?? true} onChange={(v) => void save({ identifyNewArt: v })} label={s.newArt} />
            </Row>
          </>
        )}
      </div>
      {counts && (claude.keyEnds || claude.appLink || counts.review + counts.applied > 0) && (
        <div className="mt-6 border-t border-line pt-5">
          <h3 className="font-display text-md font-bold text-ink">{titleCase(s.answers)}</h3>
          <div className="mt-2">
            <Row label={s.fileSure} hint={s.fileSureHint}>
              <Switch checked={settings?.fileSureAnswers ?? true} onChange={(v) => void save({ fileSureAnswers: v })} label={s.fileSure} />
            </Row>
            <ul className="py-1.5">
              {(
                [
                  ["is:suggested", s.toReview, counts.review],
                  ["is:identified", s.filedByClaude, counts.applied],
                ] as const
              ).map(([q, label, n]) => (
                <li key={q} className="flex items-baseline py-1 text-base">
                  <QueryLink query={q} title={label}>
                    {label}
                  </QueryLink>
                  <Count value={n} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <p className="mt-6 max-w-2xl text-sm text-ink-3">{s.sent}</p>
    </Section>
  );
}
