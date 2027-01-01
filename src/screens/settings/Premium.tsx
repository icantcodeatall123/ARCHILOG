import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { keys } from "@/ipc/keys";
import { usePremium } from "@/ipc/queries";
import type { PremiumDevice } from "@/ipc/types";
import { titleCase } from "@/lib/titleCase";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Row, Section } from "./parts";

const s = strings.premium;

/** What the page waits for the browser to do. */
type Waiting = "google" | "payment" | null;

const about = (d: PremiumDevice) => [s.platforms[d.platform], s.linkedOn(new Date(d.linkedAt).toLocaleDateString())].filter(Boolean).join(" · ");

/** Buy premium or link the account it was bought with, and the computers it is on (D-181). */
export function PremiumSettings() {
  const client = useQueryClient();
  const state = usePremium().data;
  const [waiting, setWaiting] = useState<Waiting>(null);
  const [busy, setBusy] = useState(false);
  /** The computers in the way, and whether paying comes next. */
  const [full, setFull] = useState<{ devices: PremiumDevice[]; thenBuy: boolean } | null>(null);
  const linked = !!state?.email;
  const paying = waiting === "payment" && !state?.premium;

  const reload = () => client.invalidateQueries({ queryKey: keys.premium });
  // Opening the page asks the server once; while a payment is open, every few seconds.
  const check = useQuery({
    queryKey: keys.premiumCheck,
    queryFn: async () => {
      try {
        const now = await api.refreshPremium();
        client.setQueryData(keys.premium, now);
        return now.premium;
      } catch (e) {
        void reload();
        throw e;
      }
    },
    enabled: linked,
    staleTime: 0,
    retry: false,
    refetchInterval: paying ? 4000 : false,
  });

  const arrived = waiting === "payment" && !!state?.premium;
  useEffect(() => {
    if (arrived) toast(s.bought, { duration: 4000 });
  }, [arrived]);

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setWaiting(null);
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      await reload();
    }
  };

  const pay = async () => {
    setWaiting("payment");
    await api.buyPremium();
  };

  /** Go on with what linking was for. An account that has premium already is not sold it again. */
  const afterLink = async (thenBuy: boolean) => {
    setWaiting(null);
    setFull(null);
    const now = await api.premiumState();
    client.setQueryData(keys.premium, now);
    if (thenBuy && !now.premium) await pay();
    else toast(s.linkedToast, { duration: 2500 });
  };

  const link = (thenBuy: boolean) =>
    act(async () => {
      setWaiting("google");
      const answer = await api.linkGoogle();
      if (answer.status === "linked") return afterLink(thenBuy);
      setWaiting(null);
      if (answer.status === "deviceLimit") setFull({ devices: answer.devices, thenBuy });
    });

  const giveUp = () => {
    setFull(null);
    setWaiting(null);
    void api.cancelLinkGoogle();
  };

  if (!state) return null;
  return (
    <Section id="premium" title={strings.settings.sections.premium} intro={s.intro}>
      {waiting === "google" && (
        <Row label={s.waiting} hint={s.waitingHint}>
          <Button variant="ghost" size="sm" onClick={giveUp}>
            {s.cancel}
          </Button>
        </Row>
      )}
      {!linked && waiting !== "google" && (
        <>
          <Row label={s.status} hint={s.buyHint}>
            <Button variant="primary" disabled={busy} onClick={() => void link(true)}>
              {s.buy}
            </Button>
          </Row>
          <Row label={s.have} hint={s.haveHint}>
            <Button disabled={busy} onClick={() => void link(false)}>
              {s.link}
            </Button>
          </Row>
        </>
      )}
      {linked && (
        <>
          <Row label={s.account}>
            <span className="text-base text-ink-2 [overflow-wrap:anywhere]">{state.email}</span>
          </Row>
          <Row label={paying ? s.paying : s.status} hint={paying ? s.payingHint : undefined}>
            {state.premium && <span className="text-base text-ink-2">{s.yes}</span>}
            {!state.premium && !paying && (
              <>
                <span className="text-base text-ink-3">{s.no}</span>
                <Button variant="primary" disabled={busy} onClick={() => void act(pay)}>
                  {s.buy}
                </Button>
              </>
            )}
            {paying && (
              <Button variant="ghost" size="sm" onClick={giveUp}>
                {s.cancel}
              </Button>
            )}
          </Row>
          {check.error && (
            <p role="alert" className="py-2.5 text-sm text-danger">
              {errorMessage(check.error)}
            </p>
          )}
          <h3 className="mt-6 border-t border-line pt-5 font-display text-md font-bold text-ink">{titleCase(s.computers)}</h3>
          <div className="mt-2">
            {state.devices.map((d) => (
              <Row key={d.id} label={d.name} hint={about(d)}>
                {d.current && <span className="text-sm text-ink-3">{s.thisOne}</span>}
                <Button variant="dangerQuiet" size="sm" disabled={busy} aria-label={s.unlinkFor(d.name)} onClick={() => void act(() => api.unlinkDevice(d.id))}>
                  {s.unlink}
                </Button>
              </Row>
            ))}
          </div>
        </>
      )}
      {state.locked.length > 0 && (
        <>
          <h3 className="mt-6 border-t border-line pt-5 font-display text-md font-bold text-ink">{titleCase(s.adds)}</h3>
          <div className="mt-2">
            {state.imageLimit != null && <Row label={s.limit(state.imageLimit)} hint={s.limitHint} />}
            {state.locked.map((f) => (
              <Row key={f} label={s.features[f].name} hint={s.features[f].about} />
            ))}
          </div>
        </>
      )}
      <Dialog open={!!full} onOpenChange={(o) => !o && giveUp()} title={s.fullTitle} description={s.fullBody}>
        {full?.devices.map((d) => (
          <Row key={d.id} label={d.name} hint={about(d)}>
            <Button
              variant="dangerQuiet"
              size="sm"
              disabled={busy}
              aria-label={s.unlinkFor(d.name)}
              onClick={() =>
                void act(async () => {
                  const answer = await api.replaceDevice(d.id);
                  if (answer.status === "linked") await afterLink(full.thenBuy);
                })
              }
            >
              {s.unlink}
            </Button>
          </Row>
        ))}
        <div className="mt-5 flex justify-end">
          <Button variant="ghost" onClick={giveUp}>
            {s.cancel}
          </Button>
        </div>
      </Dialog>
    </Section>
  );
}
