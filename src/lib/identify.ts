// Asking the user's own Claude which work an image shows (D-171).
import { useCallback } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { invalidateFor, keys } from "@/ipc/keys";
import { useLocked, useOpenPremium } from "./premium";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";

/**
 * The models on offer, best first. `perImage` is an estimate in dollars: about 3,300 tokens in for
 * the photo and its facts, 900 out with the thinking, at the prices of December 2026. The
 * instructions are cached and hardly count.
 */
export const CLAUDE_MODELS = [
  { id: "claude-opus-5-6", name: "Opus 5.6", perImage: 0.03 },
  { id: "claude-sonnet-5-6", name: "Sonnet 5.6", perImage: 0.015 },
  { id: "claude-haiku-5-5", name: "Haiku 5.5", perImage: 0.001 },
] as const;

/** More images than this are not sent before the user has seen the cost (`ASK_ABOVE` in identify.rs). */
const ASK_ABOVE = 100;

export const claudeModel = (id: string | undefined) => CLAUDE_MODELS.find((m) => m.id === id) ?? CLAUDE_MODELS[0];

/** What identifying `n` images costs about, as it is said: "$3", "$1.50", "less than $1". */
export function costText(model: string | undefined, n: number): string {
  const dollars = claudeModel(model).perImage * n;
  if (dollars < 1) return strings.claude.underADollar;
  return dollars < 10 ? `$${dollars.toFixed(2).replace(/\.00$/, "")}` : `$${Math.round(dollars).toLocaleString()}`;
}

export function useOpenClaudeSettings() {
  const navigate = useNavigate();
  return useCallback(() => {
    useUiStore.getState().set({ settingsPage: "claude", viewer: null, bulkEdit: null, indexOpen: false });
    void navigate({ to: "/settings" });
  }, [navigate]);
}

/** Put images in the queue for Claude. Returns how many were not in it yet. */
async function queue(client: QueryClient, assetIds: string[]) {
  try {
    const n = await api.identify(assetIds);
    invalidateFor(client, { entities: [{ kind: "identification", ids: assetIds }] });
    return n;
  } catch (e) {
    toast.error(errorMessage(e));
    return null;
  }
}

/** Send images to Claude now. */
export async function sendToClaude(client: QueryClient, assetIds: string[]) {
  const n = await queue(client, assetIds);
  if (n !== null && assetIds.length > 1) toast(strings.claude.asking(n), { duration: 2500 });
}

/** Open the Claude app with the question ready. It can only be sent there, by the user. */
export async function askClaudeApp() {
  try {
    await api.askClaudeApp(strings.claude.appPrompt);
    toast(strings.claude.appAsked, { duration: 4000 });
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

/** Identify images. Without a linked Claude this leads to where one is linked. */
export function useIdentify() {
  const client = useQueryClient();
  const openSettings = useOpenClaudeSettings();
  const locked = useLocked("identify");
  const openPremium = useOpenPremium();
  return useCallback(
    async (assetIds: string[]) => {
      if (locked) return openPremium();
      const state = await client.fetchQuery({ queryKey: keys.claude, queryFn: api.claudeState }).catch(() => null);
      if (state && !state.keyEnds && state.appLink && state.appSeen) {
        if ((await queue(client, assetIds)) !== null) await askClaudeApp();
      } else if (!state?.keyEnds) openSettings();
      else if (assetIds.length > ASK_ABOVE) useUiStore.getState().set({ identifyAsk: assetIds });
      else await sendToClaude(client, assetIds);
    },
    [client, openSettings, locked, openPremium],
  );
}
