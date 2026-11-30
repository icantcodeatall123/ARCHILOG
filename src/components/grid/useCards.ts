import { useQuery } from "@tanstack/react-query";
import { api } from "@/ipc";
import { keys } from "@/ipc/keys";
import type { CardView } from "@/ipc/types";

/** Card view models for a short list of items (previews, filmstrips). */
export function useCards(kinds: string, ids: string[]): CardView[] {
  const q = useQuery({ queryKey: keys.cards(kinds, ids), queryFn: () => api.cards(kinds, ids), enabled: ids.length > 0, staleTime: Infinity });
  return q.data ?? [];
}
