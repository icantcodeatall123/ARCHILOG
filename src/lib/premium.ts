// What is for members (D-183). Which features those are is said by the app, in premium.rs.
import { useCallback } from "react";
import { useNavigate } from "@tanstack/react-router";
import { usePremium } from "@/ipc/queries";
import type { PremiumFeature } from "@/ipc/types";
import { useUiStore } from "@/state/ui";

export const useLocked = (feature: PremiumFeature) => usePremium().data?.locked.includes(feature) ?? false;

export function useOpenPremium() {
  const navigate = useNavigate();
  return useCallback(() => {
    useUiStore.getState().set({ settingsPage: "premium", viewer: null, bulkEdit: null, indexOpen: false });
    void navigate({ to: "/settings" });
  }, [navigate]);
}
