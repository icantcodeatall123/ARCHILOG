import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api } from "@/ipc";
import { useExecute, usePeople } from "@/ipc/queries";
import type { AssetCreditRole } from "@/ipc/bindings";
import { scoreAll } from "@/lib/fuzzy";
import { strings } from "@/strings";
import { Dialog } from "@/components/ui/dialog";
import { Input, Segmented } from "@/components/ui/controls";
import { BuildingPicker } from "./BuildingPicker";
import { TagPicker } from "./TagPicker";
import { useTaggerStore } from "./bus";

/** The tagging panel for a selection: tags, building, credit, or collection. */
export function Tagger() {
  const request = useTaggerStore((s) => s.request);
  const set = useTaggerStore((s) => s.set);
  const close = () => set(null);
  const s = strings.tagging;
  const title = !request ? "" : request.kind === "tags" ? s.tagTitle(request.assetIds.length) : request.kind === "building" ? s.buildingTitle(request.assetIds.length) : request.kind === "credit" ? s.creditTitle : s.collectionTitle;
  return (
    <Dialog open={!!request} onOpenChange={(o) => !o && close()} title={title} flush className="top-[18%] w-max max-w-[min(48rem,calc(100vw-48px))] min-w-[min(560px,calc(100vw-48px))] translate-y-0">
      {request?.kind === "tags" && <TagsPanel assetIds={request.assetIds} regionId={request.regionId} onDone={close} />}
      {request?.kind === "building" && <BuildingPicker assetIds={request.assetIds} onDone={close} />}
      {request?.kind === "credit" && <CreditPanel assetIds={request.assetIds} onDone={close} />}
      {request?.kind === "collection" && <CollectionPanel assetIds={request.assetIds} regionId={request.regionId} onDone={close} />}
    </Dialog>
  );
}

function TagsPanel({ assetIds, regionId, onDone }: { assetIds: string[]; regionId?: string; onDone: () => void }) {
  const client = useQueryClient();
  const states = useQuery({ queryKey: ["tagStates", assetIds], queryFn: () => api.tagStates(assetIds), enabled: !regionId, staleTime: 0 });
  const counts = useMemo(() => new Map((states.data ?? []).map((s) => [s.tagId, s.count])), [states.data]);
  const targets = regionId ? [{ kind: "region" as const, id: regionId }] : assetIds.map((id) => ({ kind: "asset" as const, id }));
  return (
    <div>
      <TagPicker targets={targets} counts={counts} appliesTo={regionId ? "region" : "asset"} onDone={onDone} onChanged={() => void client.invalidateQueries({ queryKey: ["tagStates"] })} />
    </div>
  );
}

function CreditPanel({ assetIds, onDone }: { assetIds: string[]; onDone: () => void }) {
  const people = usePeople();
  const execute = useExecute();
  const [q, setQ] = useState("");
  const [role, setRole] = useState<AssetCreditRole>("photographer");
  const s = strings.tagging;
  const rows = useMemo(
    () =>
      (people.data ?? [])
        .map((p) => ({ p, sc: scoreAll(q, p.name, p.aliases) }))
        .filter((x) => x.sc > 0)
        .sort((a, b) => b.sc - a.sc)
        .slice(0, 20)
        .map((x) => x.p),
    [people.data, q],
  );
  const add = (personId: string) => execute.mutate({ type: "addAssetCredit", assetIds, personId, role }, { onSuccess: onDone });
  const createAndAdd = () =>
    execute.mutate({ type: "createPerson", input: { name: q.trim(), professions: role === "photographer" ? ["photographer"] : [] } }, { onSuccess: (r) => r.created[0] && add(r.created[0]) });
  return (
    <div className="p-4">
      <Segmented<AssetCreditRole>
        label={s.role}
        value={role}
        onChange={setRole}
        options={[
          { value: "photographer", label: s.roles.photographer },
          { value: "drawing_author", label: s.roles.drawing_author },
          { value: "source", label: s.roles.source },
        ]}
      />
      <Input autoFocus className="mt-3" value={q} onChange={(e) => setQ(e.target.value)} placeholder={s.personPlaceholder} aria-label={s.personPlaceholder} onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (rows[0]) add(rows[0].id);
          else if (q.trim()) createAndAdd();
        }
      }} />
      <ul className="al-scroll mt-3 max-h-[300px]">
        {rows.map((p) => (
          <li key={p.id}>
            <button type="button" className="flex h-9 w-full items-center rounded-sm px-2.5 text-left text-base hover:bg-hover" onClick={() => add(p.id)}>
              {p.name}
            </button>
          </li>
        ))}
        {q.trim() && !rows.some((p) => p.name.toLowerCase() === q.trim().toLowerCase()) && (
          <li>
            <button type="button" className="flex h-9 w-full items-center gap-2 rounded-sm px-2.5 text-left text-base hover:bg-hover" onClick={createAndAdd}>
              <span className="text-brand">+</span> {s.createNamed(q.trim())}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

function CollectionPanel({ assetIds, regionId, onDone }: { assetIds: string[]; regionId?: string; onDone: () => void }) {
  const counts = useQuery({ queryKey: ["indexCounts"], queryFn: api.indexCounts });
  const execute = useExecute();
  const [q, setQ] = useState("");
  const s = strings.tagging;
  const collections = (counts.data?.find((f) => f.key === "collections")?.values ?? []).filter((c) => scoreAll(q, c.label) > 0);
  const items = regionId ? [{ kind: "region" as const, id: regionId }] : assetIds.map((id) => ({ kind: "asset" as const, id }));
  const add = (collectionId: string) => execute.mutate({ type: "addToCollection", collectionId, items }, { onSuccess: onDone });
  const create = () => execute.mutate({ type: "createCollection", name: q.trim(), kind: "manual", query: null }, { onSuccess: (r) => r.created[0] && add(r.created[0]) });
  return (
    <div className="p-4">
      <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={s.collectionPlaceholder} aria-label={s.collectionPlaceholder} onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (collections[0]) add(collections[0].id);
          else if (q.trim()) create();
        }
      }} />
      <ul className="al-scroll mt-3 max-h-[300px]">
        {collections.map((c) => (
          <li key={c.id}>
            <button type="button" className="flex h-9 w-full items-center justify-between rounded-sm px-2.5 text-left text-base hover:bg-hover" onClick={() => add(c.id)}>
              {c.label}
              <span className="tabular text-xs text-ink-3">{c.count}</span>
            </button>
          </li>
        ))}
        {q.trim() && (
          <li>
            <button type="button" className="flex h-9 w-full items-center gap-2 rounded-sm px-2.5 text-left text-base hover:bg-hover" onClick={create}>
              <span className="text-brand">+</span> {s.newCollection(q.trim())}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
